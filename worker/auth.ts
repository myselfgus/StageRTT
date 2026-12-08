/**
 * OIDC login (Cloudflare Access SaaS app) + signed session cookie.
 * Same pattern as dr-admin — protects doctor-only APIs, not patient join.
 */

import type { Env } from "./env"

function b64urlEncode(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let bin = ""
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}
function b64urlDecode(s: string): Uint8Array {
  s = s.replace(/-/g, "+").replace(/_/g, "/")
  while (s.length % 4) s += "="
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
const encStr = (s: string) => b64urlEncode(new TextEncoder().encode(s))
const decStr = (s: string) => new TextDecoder().decode(b64urlDecode(s))
const buf = (b: Uint8Array): BufferSource => b as unknown as BufferSource
const bytes = (s: string): BufferSource => buf(new TextEncoder().encode(s))

async function hmacKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    bytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  )
}
async function hmacSign(secret: string, data: string): Promise<string> {
  return b64urlEncode(
    await crypto.subtle.sign("HMAC", await hmacKey(secret), bytes(data)),
  )
}
async function hmacVerify(
  secret: string,
  data: string,
  sig: string,
): Promise<boolean> {
  return crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    buf(b64urlDecode(sig)),
    bytes(data),
  )
}

function sessionSecret(env: Env): string {
  return (
    env.SESSION_SECRET?.trim() ||
    env.OIDC_CLIENT_SECRET?.trim() ||
    "dev-insecure-session-secret"
  )
}

export function randomToken(n = 32): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(n)))
}

export async function createSession(
  env: Env,
  email: string,
  ttlSec = 86400 * 7,
): Promise<string> {
  const payload = encStr(
    JSON.stringify({ email, exp: Math.floor(Date.now() / 1000) + ttlSec }),
  )
  return `${payload}.${await hmacSign(sessionSecret(env), payload)}`
}

export async function verifySession(
  env: Env,
  token?: string | null,
): Promise<{ email: string } | null> {
  if (!token) return null
  const [payload, sig] = token.split(".")
  if (!payload || !sig) return null
  if (!(await hmacVerify(sessionSecret(env), payload, sig))) return null
  try {
    const obj = JSON.parse(decStr(payload)) as { email: string; exp: number }
    if (obj.exp < Math.floor(Date.now() / 1000)) return null
    return { email: obj.email }
  } catch {
    return null
  }
}

export async function packOidcState(
  env: Env,
  state: string,
  nonce: string,
  returnTo: string,
): Promise<string> {
  const payload = encStr(
    JSON.stringify({
      state,
      nonce,
      returnTo,
      exp: Math.floor(Date.now() / 1000) + 600,
    }),
  )
  return `${payload}.${await hmacSign(sessionSecret(env), payload)}`
}

export async function unpackOidcState(
  env: Env,
  token?: string | null,
): Promise<{ state: string; nonce: string; returnTo: string } | null> {
  if (!token) return null
  const [payload, sig] = token.split(".")
  if (!payload || !sig) return null
  if (!(await hmacVerify(sessionSecret(env), payload, sig))) return null
  try {
    const obj = JSON.parse(decStr(payload)) as {
      state: string
      nonce: string
      returnTo?: string
      exp: number
    }
    if (obj.exp < Math.floor(Date.now() / 1000)) return null
    return {
      state: obj.state,
      nonce: obj.nonce,
      returnTo: obj.returnTo || "/",
    }
  } catch {
    return null
  }
}

export function oidcConfigured(env: Env): boolean {
  return Boolean(
    env.OIDC_ISSUER?.trim() &&
      env.OIDC_CLIENT_ID?.trim() &&
      env.OIDC_CLIENT_SECRET?.trim(),
  )
}

export function redirectUri(env: Env, requestUrl: string): string {
  if (env.REDIRECT_URI?.trim()) return env.REDIRECT_URI.trim()
  const origin = new URL(requestUrl).origin
  return `${origin}/auth/callback`
}

export function buildAuthUrl(
  env: Env,
  state: string,
  nonce: string,
  redirect: string,
): string {
  const u = new URL(`${env.OIDC_ISSUER}/authorization`)
  u.searchParams.set("response_type", "code")
  u.searchParams.set("client_id", env.OIDC_CLIENT_ID!)
  u.searchParams.set("redirect_uri", redirect)
  u.searchParams.set("scope", "openid email profile")
  u.searchParams.set("state", state)
  u.searchParams.set("nonce", nonce)
  return u.toString()
}

export async function exchangeCode(
  env: Env,
  code: string,
  redirect: string,
): Promise<{ id_token: string }> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirect,
    client_id: env.OIDC_CLIENT_ID!,
    client_secret: env.OIDC_CLIENT_SECRET!,
  })
  const r = await fetch(`${env.OIDC_ISSUER}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  if (!r.ok) throw new Error(`token endpoint ${r.status}: ${await r.text()}`)
  return (await r.json()) as { id_token: string }
}

export async function verifyIdToken(
  env: Env,
  idToken: string,
  expectedNonce: string,
): Promise<{ email: string }> {
  const [h, p, s] = idToken.split(".")
  if (!h || !p || !s) throw new Error("id_token malformado")
  const header = JSON.parse(decStr(h)) as { kid?: string }
  const payload = JSON.parse(decStr(p)) as {
    iss: string
    aud: string | string[]
    exp: number
    nonce?: string
    email?: string
  }

  const jwks = (await (
    await fetch(`${env.OIDC_ISSUER}/jwks`)
  ).json()) as { keys: Array<JsonWebKey & { kid?: string }> }
  const jwk = jwks.keys.find((k) => k.kid === header.kid) ?? jwks.keys[0]
  if (!jwk) throw new Error("chave JWKS não encontrada")
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk as JsonWebKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  )
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    buf(b64urlDecode(s)),
    bytes(`${h}.${p}`),
  )
  if (!ok) throw new Error("assinatura do id_token inválida")

  if (payload.iss !== env.OIDC_ISSUER) throw new Error("iss inválido")
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
  if (!aud.includes(env.OIDC_CLIENT_ID!)) throw new Error("aud inválido")
  if (payload.exp < Math.floor(Date.now() / 1000))
    throw new Error("id_token expirado")
  if (expectedNonce && payload.nonce !== expectedNonce)
    throw new Error("nonce inválido")
  if (!payload.email) throw new Error("id_token sem email")
  return { email: payload.email }
}

export function isAllowedEmail(env: Env, email: string): boolean {
  const list = (env.ALLOWED_EMAIL || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (list.length === 0) return false
  return list.includes(email.toLowerCase())
}

export function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get("Cookie") ?? ""
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=")
    if (k === name) return decodeURIComponent(v.join("="))
  }
  return null
}

export function cookie(
  name: string,
  value: string,
  maxAgeSec: number,
): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
  ].join("; ")
}

export const SESS_COOKIE = "tc_sess"
export const OIDC_COOKIE = "tc_oidc"

/**
 * Validate Cloudflare Access JWT (edge self-hosted app).
 * Header: Cf-Access-Jwt-Assertion
 * Docs: https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
 */
export async function verifyAccessJwt(
  env: Env,
  request: Request,
): Promise<{ email: string } | null> {
  const token =
    request.headers.get("Cf-Access-Jwt-Assertion") ||
    getCookie(request, "CF_Authorization")
  if (!token || !env.ACCESS_TEAM_DOMAIN?.trim() || !env.ACCESS_AUD?.trim()) {
    return null
  }

  try {
    const team = env.ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, "").replace(
      /\/$/,
      "",
    )
    const [h, p, s] = token.split(".")
    if (!h || !p || !s) return null
    const header = JSON.parse(decStr(h)) as { kid?: string; alg?: string }
    const payload = JSON.parse(decStr(p)) as {
      email?: string
      aud?: string | string[]
      exp?: number
      iss?: string
    }

    const certsUrl = `https://${team}/cdn-cgi/access/certs`
    const certs = (await (await fetch(certsUrl)).json()) as {
      keys: Array<JsonWebKey & { kid?: string }>
    }
    const jwk =
      certs.keys.find((k) => k.kid === header.kid) ?? certs.keys[0]
    if (!jwk) return null

    const key = await crypto.subtle.importKey(
      "jwk",
      jwk as JsonWebKey,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    )
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      buf(b64urlDecode(s)),
      bytes(`${h}.${p}`),
    )
    if (!ok) return null

    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud || ""]
    if (!aud.includes(env.ACCESS_AUD)) return null
    if (!payload.email || !isAllowedEmail(env, payload.email)) return null
    return { email: payload.email }
  } catch {
    return null
  }
}

/** Doctor identity from Access JWT and/or OIDC session cookie. */
export async function resolveDoctor(
  env: Env,
  request: Request,
): Promise<{ email: string } | null> {
  const fromAccess = await verifyAccessJwt(env, request)
  if (fromAccess) return fromAccess
  const sess = await verifySession(env, getCookie(request, SESS_COOKIE))
  if (sess && isAllowedEmail(env, sess.email)) return sess
  return null
}

/** Conferência da sala por nome (/sala/{slug}) — vale 12 h neste navegador. */
export const SALA_COOKIE = "tc_sala"

export async function signSala(env: Env, slug: string, meetingId: string, ttlSec = 12 * 3600): Promise<string> {
  const payload = encStr(JSON.stringify({ slug, meetingId, exp: Math.floor(Date.now() / 1000) + ttlSec }))
  return `${payload}.${await hmacSign(sessionSecret(env), payload)}`
}

export async function readSala(env: Env, token: string | null, slug: string): Promise<string | null> {
  if (!token) return null
  const [payload, sig] = token.split(".")
  if (!payload || !sig || !(await hmacVerify(sessionSecret(env), payload, sig))) return null
  try {
    const o = JSON.parse(decStr(payload)) as { slug: string; meetingId: string; exp: number }
    return o.slug === slug && o.exp >= Math.floor(Date.now() / 1000) ? o.meetingId : null
  } catch {
    return null
  }
}
