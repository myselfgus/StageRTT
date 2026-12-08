import { WorkerEntrypoint } from "cloudflare:workers"
import { Hono } from "hono"
import type { MiddlewareHandler } from "hono"
import { cors } from "hono/cors"
import type { ContentfulStatusCode } from "hono/utils/http-status"
import { z } from "zod"
import {
  buildAuthUrl,
  cookie,
  createSession,
  exchangeCode,
  getCookie,
  isAllowedEmail,
  OIDC_COOKIE,
  oidcConfigured,
  packOidcState,
  randomToken,
  readSala,
  redirectUri,
  resolveDoctor,
  SALA_COOKIE,
  SESS_COOKIE,
  signSala,
  unpackOidcState,
  verifyIdToken,
} from "./auth"
import {
  assertConfigured,
  ConfigError,
  hasR2RecordingStorage,
  type Env,
} from "./env"
import {
  addParticipant,
  atualizarSala,
  createMeeting,
  encerrarSessaoAtiva,
  gravacaoAtiva,
  iniciarGravacaoAudio,
  listarSalas,
  makeParticipantId,
  pararGravacao,
  RealtimeKitError,
  startRecording,
} from "./realtimekit"
import {
  corpoConfigSala,
  encerrarSessaoDaSala,
  idsDeTodasAsSalas,
  acessoValido,
  iniciarOuReusarGravacao,
  respostaDoAcesso,
  type AgendaAccess,
} from "./regras"

type Vars = { doctorEmail?: string }

const app = new Hono<{ Bindings: Env; Variables: Vars }>()

app.use(
  "/api/*",
  cors({
    origin: (origin) => origin || "*",
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type"],
    maxAge: 86400,
  }),
)

/** Doctor required: CF Access JWT (edge) and/or OIDC session cookie. */
const requireDoctor: MiddlewareHandler<{
  Bindings: Env
  Variables: Vars
}> = async (c, next) => {
  const doctor = await resolveDoctor(c.env, c.req.raw)
  if (doctor) {
    c.set("doctorEmail", doctor.email)
    return next()
  }

  // Local fallback: ACCESS_PIN still accepted if OIDC/Access not configured
  if (!oidcConfigured(c.env) && !c.env.ACCESS_AUD && c.env.ACCESS_PIN?.trim()) {
    return next()
  }

  if (!oidcConfigured(c.env) && !c.env.ACCESS_AUD && !c.env.ACCESS_PIN?.trim()) {
    c.set("doctorEmail", "dev@local")
    return next()
  }

  return c.json(
    {
      error: "Autenticação do médico necessária",
      loginPath: "/auth/login",
    },
    401,
  )
}

app.get("/api/health", async (c) => {
  const doctorId = await resolveDoctor(c.env, c.req.raw)
  const doctor = doctorId ? { email: doctorId.email } : null

  const configured = Boolean(
    c.env.CLOUDFLARE_API_TOKEN &&
      c.env.CLOUDFLARE_ACCOUNT_ID &&
      c.env.REALTIMEKIT_APP_ID,
  )
  return c.json({
    ok: true,
    service: "dr-teleconsulta",
    configured,
    siteName: c.env.SITE_NAME || "Teleconsulta",
    requiresAccessPin: Boolean(c.env.ACCESS_PIN?.trim()) && !oidcConfigured(c.env),
    doctorAuth: oidcConfigured(c.env) ? "oidc" : c.env.ACCESS_PIN?.trim() ? "pin" : "open",
    doctor,
    recordOnStart: c.env.RECORD_ON_START !== "false",
    r2Recordings: hasR2RecordingStorage(c.env)
      ? {
          bucket: c.env.R2_RECORDINGS_BUCKET || "audiocalls",
          path: c.env.R2_RECORDINGS_PATH || "teleconsulta",
        }
      : null,
  })
})

app.get("/api/me", async (c) => {
  const doctor = await resolveDoctor(c.env, c.req.raw)
  if (doctor) {
    return c.json({ authenticated: true, email: doctor.email, role: "doctor" })
  }
  return c.json({ authenticated: false, role: null })
})

/**
 * Active tele sessions from agenda (doctor-only).
 * GET /api/sessions
 */
app.get("/api/sessions", requireDoctor, async (c) => {
  const r = await listSessions(c.env)
  return c.json(r.body, r.status)
})

async function listSessions(env: Env) {
  if (!env.AGENDA) {
    return { status: 200 as const, body: { sessions: [], warning: "Binding AGENDA não configurado" } }
  }
  if (!env.INTERNAL_API_SECRET?.trim()) {
    return { status: 200 as const, body: { sessions: [], warning: "INTERNAL_API_SECRET ausente" } }
  }
  try {
    const res = await env.AGENDA.fetch(
      new Request("https://agenda.internal/internal/active-meetings", {
        method: "GET",
        headers: {
          "X-Internal-Secret": env.INTERNAL_API_SECRET,
        },
      }),
    )
    const data = (await res.json()) as {
      meetings?: Array<Record<string, unknown>>
      error?: string
    }
    if (!res.ok) {
      return {
        status: 502 as const,
        body: {
          sessions: [],
          error: data.error || `Agenda HTTP ${res.status}`,
        },
      }
    }
    const base = (
      env.PUBLIC_BASE_URL || "https://tele.exemplo.com"
    ).replace(/\/$/, "")
    const sessions = (data.meetings || []).map((m) => {
      const meetingId = String(m.meeting_id || "")
      return {
        id: m.id,
        title: m.title,
        person_name: m.person_name || "",
        person_email: m.person_email || "",
        starts_at: m.starts_at,
        ends_at: m.ends_at,
        status: m.status,
        meeting_id: meetingId,
        patient_url:
          m.patient_url || m.join_url || (meetingId ? `${base}/sala/${meetingId}` : null),
        host_url: m.host_url || (meetingId ? `${base}/host/${meetingId}` : null),
        payment_status: m.payment_status ?? null,
        pay_url: m.pay_url ?? null,
        patient_can_join: m.patient_can_join ?? null,
        amount_label: m.amount_label ?? null,
      }
    })
    return { status: 200 as const, body: { sessions, generatedAt: new Date().toISOString() } }
  } catch (err) {
    console.error("sessions list", err)
    return {
      status: 502 as const,
      body: {
        sessions: [],
        error: err instanceof Error ? err.message : "Falha ao listar sessões",
      },
    }
  }
}

// ── Auth routes (OIDC) ───────────────────────────────────────────────────────

app.get("/auth/login", async (c) => {
  if (!oidcConfigured(c.env)) {
    return c.text(
      "OIDC não configurado. Defina OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET.",
      503,
    )
  }
  const returnTo = c.req.query("returnTo") || "/"
  const state = randomToken()
  const nonce = randomToken()
  const packed = await packOidcState(c.env, state, nonce, returnTo)
  const redirect = redirectUri(c.env, c.req.url)
  const headers = new Headers({
    Location: buildAuthUrl(c.env, state, nonce, redirect),
  })
  headers.append("Set-Cookie", cookie(OIDC_COOKIE, packed, 600))
  return new Response(null, { status: 302, headers })
})

app.get("/auth/callback", async (c) => {
  if (!oidcConfigured(c.env)) return c.text("OIDC não configurado", 503)
  const code = c.req.query("code")
  const state = c.req.query("state")
  const saved = await unpackOidcState(c.env, getCookie(c.req.raw, OIDC_COOKIE))
  if (!code || !state || !saved || saved.state !== state) {
    return c.text(
      "Falha na autenticação (state inválido). Tente entrar novamente.",
      400,
    )
  }
  try {
    const redirect = redirectUri(c.env, c.req.url)
    const { id_token } = await exchangeCode(c.env, code, redirect)
    const { email } = await verifyIdToken(c.env, id_token, saved.nonce)
    if (!isAllowedEmail(c.env, email)) {
      return c.text("Acesso negado para este usuário.", 403)
    }
    const sess = await createSession(c.env, email)
    const dest = saved.returnTo.startsWith("/") ? saved.returnTo : "/"
    const headers = new Headers({ Location: dest })
    headers.append("Set-Cookie", cookie(SESS_COOKIE, sess, 86400 * 7))
    headers.append("Set-Cookie", cookie(OIDC_COOKIE, "", 0))
    return new Response(null, { status: 302, headers })
  } catch (e) {
    return c.text(
      `Falha na autenticação: ${e instanceof Error ? e.message : String(e)}`,
      400,
    )
  }
})

app.get("/auth/logout", () => {
  const headers = new Headers({ Location: "/" })
  headers.append("Set-Cookie", cookie(SESS_COOKIE, "", 0))
  return new Response(null, { status: 302, headers })
})

// ── Doctor-only APIs ─────────────────────────────────────────────────────────

const createSchema = z.object({
  title: z.string().trim().min(2).max(120).optional(),
  hostName: z.string().trim().min(2).max(80),
  accessPin: z.string().trim().max(64).optional(),
})

function checkAccessPin(env: Env, pin?: string): void {
  const required = env.ACCESS_PIN?.trim()
  if (!required) return
  if (oidcConfigured(env)) return // OIDC replaces PIN when configured
  if (!pin || pin !== required) {
    throw new AccessError("PIN de acesso inválido")
  }
}

class AccessError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AccessError"
  }
}

/** Create a meeting — doctor only. */
app.post("/api/meetings", requireDoctor, async (c) => {
  const r = await createHostMeeting(c.env, () => c.req.json(), c.get("doctorEmail"))
  return c.json(r.body, r.status)
})

/** `readBody` é chamado depois de assertConfigured (mesma ordem de erros da rota HTTP). */
async function createHostMeeting(
  env: Env,
  readBody: () => Promise<unknown>,
  doctorEmail: string | undefined,
) {
  try {
    assertConfigured(env)
    const body = createSchema.parse(await readBody())
    checkAccessPin(env, body.accessPin)

    const title =
      body.title?.trim() ||
      `Teleconsulta — ${new Date().toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
      })}`

    const meeting = await createMeeting(env, title)
    const hostPreset = env.HOST_PRESET || "Monochro"
    const hostName =
      body.hostName.trim() ||
      doctorEmail?.split("@")[0] ||
      "Médico"
    const participant = await addParticipant(env, meeting.id, {
      name: hostName,
      presetName: hostPreset,
      customParticipantId: makeParticipantId("host", hostName),
    })

    return {
      status: 200 as const,
      body: {
        meetingId: meeting.id,
        title: meeting.title ?? title,
        role: "host" as const,
        authToken: participant.token,
        preset: hostPreset,
        joinPath: `/sala/${meeting.id}`,
        shouldStartRecording: false,
        doctorEmail: doctorEmail ?? null,
      },
    }
  } catch (err) {
    return errorResult(err)
  }
}

/** Start recording — doctor only. */
app.post("/api/recordings/start", requireDoctor, async (c) => {
  const r = await startMeetingRecording(c.env, () => c.req.json())
  return c.json(r.body, r.status)
})

async function startMeetingRecording(env: Env, readBody: () => Promise<unknown>) {
  try {
    assertConfigured(env)
    const body = z
      .object({
        meetingId: z
          .string()
          .trim()
          .min(4)
          .max(128)
          .regex(/^[A-Za-z0-9_-]+$/),
      })
      .parse(await readBody())

    if (env.RECORD_ON_START === "false") {
      return {
        status: 400 as const,
        body: { error: "Gravação desabilitada (RECORD_ON_START=false)" },
      }
    }

    const recording = await startRecording(env, body.meetingId)
    return {
      status: 200 as const,
      body: {
        ok: true,
        recordingId: recording.id,
        status: recording.status,
        storage: hasR2RecordingStorage(env)
          ? {
              bucket: env.R2_RECORDINGS_BUCKET || "audiocalls",
              path: env.R2_RECORDINGS_PATH || "teleconsulta",
            }
          : null,
        err_message: recording.err_message ?? null,
      },
    }
  } catch (err) {
    if (
      err instanceof RealtimeKitError &&
      /already|progress|active/i.test(err.message)
    ) {
      return {
        status: 200 as const,
        body: { ok: true, alreadyRecording: true, error: err.message },
      }
    }
    return errorResult(err)
  }
}

// ── Public join (patient) + host rejoin (doctor) ─────────────────────────────

const joinSchema = z.object({
  meetingId: z
    .string()
    .trim()
    .min(4)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/, "meetingId inválido"),
  name: z.string().trim().min(2).max(80),
  role: z.enum(["host", "participant"]).default("participant"),
  accessPin: z.string().trim().max(64).optional(),
})

app.post("/api/meetings/join", async (c) => {
  try {
    assertConfigured(c.env)
    const body = joinSchema.parse(await c.req.json())

    if (body.role === "host") {
      // Host rejoin requires doctor (Access JWT / OIDC) or PIN fallback
      const doctor = await resolveDoctor(c.env, c.req.raw)
      if (!doctor) {
        if (oidcConfigured(c.env) || c.env.ACCESS_AUD) {
          return c.json(
            {
              error: "Só o médico autenticado pode entrar como host",
              loginPath: "/auth/login",
            },
            401,
          )
        }
        checkAccessPin(c.env, body.accessPin)
      }
    } else {
      // Paciente: só entra com a consulta aberta pelo médico, paga e sala aberta
      const access = await checkAgendaAccess(c.env, body.meetingId)
      const r = respostaDoAcesso(access)
      if (!r.ok) return c.json(r.body, r.status)
    }

    const preset =
      body.role === "host"
        ? c.env.HOST_PRESET || "Monochro"
        : c.env.PARTICIPANT_PRESET || "Monochro_patient"

    // Patient's own room (dr-clientes): same participant across sessions
    if (body.role === "participant" && c.env.CLIENTES) {
      const own = await c.env.CLIENTES.joinToken(body.meetingId).catch((e) => {
        console.error("clientes joinToken", e)
        return null
      })
      if (own) {
        avisarPacienteEntrou(c, body.meetingId)
        return c.json({
          meetingId: body.meetingId,
          role: body.role,
          authToken: own.token,
          preset,
          joinPath: `/sala/${body.meetingId}`,
          shouldStartRecording: false,
        })
      }
    }

    const participant = await addParticipant(c.env, body.meetingId, {
      name: body.name,
      presetName: preset,
      customParticipantId: makeParticipantId(body.role, body.name),
    })

    if (body.role === "participant") avisarPacienteEntrou(c, body.meetingId)
    return c.json({
      meetingId: body.meetingId,
      role: body.role,
      authToken: participant.token,
      preset,
      joinPath: `/sala/${body.meetingId}`,
      shouldStartRecording: false,
    })
  } catch (err) {
    return handleError(c, err)
  }
})

// ── Sala por nome: /host/{slug} (médico) e /sala/{slug} (paciente confere um dado do cadastro)
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

app.get("/api/salas/:slug/host", requireDoctor, async (c) => {
  const r = await hostSala(c.env, c.req.param("slug"))
  return c.json(r.body, r.status)
})

async function hostSala(env: Env, slug: string) {
  const sala = SLUG.test(slug) && env.CLIENTES ? await env.CLIENTES.salaPorSlug(slug) : null
  return sala
    ? { status: 200 as const, body: { meetingId: sala.meetingId } }
    : { status: 404 as const, body: { error: "Sala não encontrada" } }
}

app.get("/api/salas/:slug", async (c) => {
  const slug = c.req.param("slug")
  if (!SLUG.test(slug) || !c.env.CLIENTES) return c.json({ error: "Sala não encontrada" }, 404)
  const meetingId = await readSala(c.env, getCookie(c.req.raw, SALA_COOKIE), slug)
  if (meetingId) {
    const sala = await c.env.CLIENTES.salaPorSlug(slug).catch(() => null)
    return c.json({ meetingId, nome: sala?.nome })
  }
  const d = await c.env.CLIENTES.desafioSala(slug)
  return d ? c.json({ campo: d.campo }) : c.json({ error: "Sala não encontrada" }, 404)
})

app.post("/api/salas/:slug", async (c) => {
  const slug = c.req.param("slug")
  if (!SLUG.test(slug) || !c.env.CLIENTES) return c.json({ error: "Sala não encontrada" }, 404)
  const body = z
    .object({ campo: z.enum(["cpf", "nascimento", "cep", "nome"]), valor: z.string().max(200) })
    .safeParse(await c.req.json().catch(() => null))
  if (!body.success) return c.json({ error: "Dados inválidos" }, 400)
  const r = await c.env.CLIENTES.verificarSala(slug, body.data.campo, body.data.valor)
  if (!r.ok) {
    return c.json(
      { error: r.bloqueado ? "Muitas tentativas. Tente de novo em 15 minutos." : "Não confere. Tente de novo." },
      r.bloqueado ? 429 : 403,
    )
  }
  c.header("Set-Cookie", cookie(SALA_COOKIE, await signSala(c.env, slug, r.meetingId), 12 * 3600))
  const sala = await c.env.CLIENTES.salaPorSlug(slug).catch(() => null)
  return c.json({ meetingId: r.meetingId, nome: sala?.nome })
})

/** Public status for patient paywall UI (no PHI beyond schedule title). */
app.get("/api/meetings/:meetingId/access", async (c) => {
  const meetingId = c.req.param("meetingId")
  const access = await checkAgendaAccess(c.env, meetingId)
  if (!access) {
    const r = respostaDoAcesso(null)
    return c.json(
      { allowed: false, code: "verificacao_indisponivel", error: r.ok ? "" : r.body.error },
      503,
    )
  }
  if (access.aguardando_medico === true || access.source === "aguardando_medico") {
    return c.json({
      allowed: false,
      aguardandoMedico: true,
      source: access.source,
      title: access.title,
      startsAt: access.starts_at,
    })
  }
  return c.json({
    allowed: access.allowed,
    aguardandoMedico: false,
    source: access.source,
    payUrl: access.pay_url,
    paymentStatus: access.payment_status,
    amountLabel: access.amount_label,
    title: access.title,
    startsAt: access.starts_at,
    requirePayment: access.require_payment,
    roomClosed: Boolean(access.room_closed),
  })
})

/**
 * Consulta dr-agenda. Falha fechada: qualquer erro (sem binding, sem segredo,
 * resposta não OK, exceção) devolve null, tratado como "verificação indisponível".
 */
async function checkAgendaAccess(
  env: Env,
  meetingId: string,
): Promise<AgendaAccess | null> {
  if (!env.AGENDA || !env.INTERNAL_API_SECRET?.trim()) {
    console.error("agenda access check: binding AGENDA ou INTERNAL_API_SECRET ausente")
    return null
  }
  try {
    const q = new URLSearchParams({ meetingId })
    const res = await env.AGENDA.fetch(
      new Request(`https://agenda.internal/internal/access?${q}`, {
        headers: { "X-Internal-Secret": env.INTERNAL_API_SECRET },
      }),
    )
    if (!res.ok) {
      console.error("agenda access check: HTTP", res.status)
      return null
    }
    const dados = (await res.json()) as unknown
    if (!acessoValido(dados)) {
      console.error("agenda access check: resposta sem allowed")
      return null
    }
    return dados
  } catch (e) {
    console.error("agenda access check", e)
    return null
  }
}

/** Avisa dr-agenda que o paciente entrou. Não bloqueia nem derruba a entrada. */
function avisarPacienteEntrou(
  c: { env: Env; executionCtx: { waitUntil(promise: Promise<unknown>): void } },
  meetingId: string,
): void {
  const { AGENDA, INTERNAL_API_SECRET } = c.env
  if (!AGENDA || !INTERNAL_API_SECRET?.trim()) return
  c.executionCtx.waitUntil(
    (async () => {
      try {
        const res = await AGENDA.fetch(
          new Request("https://agenda.internal/internal/patient-joined", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Internal-Secret": INTERNAL_API_SECRET,
            },
            body: JSON.stringify({ meetingId }),
          }),
        )
        if (!res.ok) console.error("patient-joined: HTTP", res.status)
      } catch (e) {
        console.error("patient-joined", e)
      }
    })(),
  )
}

function toStatus(code: number): ContentfulStatusCode {
  if (code === 400 || code === 401 || code === 403 || code === 404) return code
  if (code === 409 || code === 422 || code === 429) return code
  if (code >= 500 && code < 600) return code as ContentfulStatusCode
  return 502
}

function handleError(
  c: {
    json: (body: unknown, status?: ContentfulStatusCode) => Response
  },
  err: unknown,
): Response {
  const r = errorResult(err)
  return c.json(r.body, r.status)
}

function errorResult(err: unknown): {
  status: ContentfulStatusCode
  body: { error: string; details?: string[] }
} {
  if (err instanceof z.ZodError) {
    return {
      status: 400,
      body: {
        error: "Dados inválidos",
        details: err.issues.map((i) => i.message),
      },
    }
  }
  if (err instanceof AccessError) {
    return { status: 401, body: { error: err.message } }
  }
  if (err instanceof ConfigError) {
    return { status: 503, body: { error: err.message } }
  }
  if (err instanceof RealtimeKitError) {
    return { status: toStatus(err.status), body: { error: err.message } }
  }
  console.error("Unhandled API error", err)
  return { status: 500, body: { error: "Erro interno" } }
}

/**
 * Internal: create meeting for dr-agenda (service binding or shared secret).
 * POST /internal/meetings  { title?, hostName? }
 */
app.post("/internal/meetings", async (c) => {
  try {
    const secret = c.req.header("X-Internal-Secret") || ""
    const expected = c.env.INTERNAL_API_SECRET?.trim()
    if (!expected || secret !== expected) {
      return c.json({ error: "Forbidden" }, 403)
    }
    const r = await createInternalMeeting(c.env, () => c.req.json().catch(() => ({})))
    return c.json(r.body, r.status)
  } catch (err) {
    return handleError(c, err)
  }
})

async function createInternalMeeting(env: Env, readBody: () => Promise<unknown>) {
  try {
    assertConfigured(env)
    const body = z
      .object({
        title: z.string().trim().min(2).max(120).optional(),
        hostName: z.string().trim().min(2).max(80).optional(),
      })
      .parse(await readBody())

    const title =
      body.title?.trim() ||
      `Teleconsulta — ${new Date().toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
      })}`
    const hostName = body.hostName?.trim() || "Dr. Gustavo Mendes e Silva"

    const meeting = await createMeeting(env, title)
    const hostPreset = env.HOST_PRESET || "Monochro"
    await addParticipant(env, meeting.id, {
      name: hostName,
      presetName: hostPreset,
      customParticipantId: makeParticipantId("host", hostName),
    })

    const base = (
      env.PUBLIC_BASE_URL || "https://tele.exemplo.com"
    ).replace(/\/$/, "")
    const joinPath = `/sala/${meeting.id}`
    const hostPath = `/host/${meeting.id}`
    return {
      status: 200 as const,
      body: {
        meetingId: meeting.id,
        title: meeting.title ?? title,
        joinPath,
        joinUrl: `${base}${joinPath}`,
        hostPath,
        hostUrl: `${base}${hostPath}`,
        shouldStartRecording: false,
      },
    }
  } catch (err) {
    return errorResult(err)
  }
}

app.all("/api/*", (c) => c.json({ error: "Não encontrado" }, 404))

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname

    // Auth + API + internal service routes
    if (
      path.startsWith("/api/") ||
      path.startsWith("/auth/") ||
      path.startsWith("/internal/")
    ) {
      return app.fetch(request, env, ctx)
    }

    // Static assets always public
    if (
      path.startsWith("/assets/") ||
      path === "/favicon.ico" ||
      path === "/robots.txt" ||
      /\.[a-zA-Z0-9]+$/.test(path)
    ) {
      return env.ASSETS.fetch(request)
    }

    // Patient surface — public SPA only under /sala/*
    if (path === "/sala" || path.startsWith("/sala/")) {
      return env.ASSETS.fetch(request)
    }

    // Doctor console (`/`, etc.). Edge Access already gates this host;
    // if a request reaches here without identity (local/dev), fall back to OIDC login.
    const doctor = await resolveDoctor(env, request)
    if (doctor) {
      return env.ASSETS.fetch(request)
    }
    if (!oidcConfigured(env) && !env.ACCESS_AUD && !env.ACCESS_PIN?.trim()) {
      return env.ASSETS.fetch(request)
    }
    if (oidcConfigured(env) && !env.ACCESS_AUD) {
      // App-only OIDC mode (no edge Access app)
      const login = new URL("/auth/login", url.origin)
      login.searchParams.set("returnTo", path === "/" ? "/" : path)
      return Response.redirect(login.toString(), 302)
    }
    // Edge Access should have challenged already; serve SPA (JWT present next request)
    return env.ASSETS.fetch(request)
  },
}

/**
 * RPC worker-to-worker (service binding). Consumidor: `wsa`, via
 * `{ service: "dr-teleconsulta", entrypoint: "TeleconsultaRPC" }`.
 *
 * Sem Cloudflare Access/OIDC/cookie/X-Internal-Secret: só chega aqui quem tem
 * service binding declarado para este worker na mesma conta — a confiança é o
 * próprio binding. As rotas HTTP continuam atrás de requireDoctor.
 *
 * Cada método reaproveita a mesma função da rota HTTP equivalente e devolve o
 * mesmo corpo JSON (erros de negócio vêm como `{ error }`, não são lançados).
 *
 * Médico: o RPC não tem identidade de sessão; usa explicitamente o primeiro
 * e-mail de `ALLOWED_EMAIL` (o wsa é usado só pelo médico).
 */
export class TeleconsultaRPC extends WorkerEntrypoint<Env> {
  /** = GET /api/sessions */
  async listSessions() {
    return (await listSessions(this.env)).body
  }

  /** = POST /api/meetings (host token para o médico) */
  async createMeeting(input: { title?: string; hostName: string; accessPin?: string }) {
    return (await createHostMeeting(this.env, async () => input, rpcDoctorEmail(this.env))).body
  }

  /** = POST /api/recordings/start */
  async startRecording(meetingId: string) {
    return (await startMeetingRecording(this.env, async () => ({ meetingId }))).body
  }

  /** = GET /api/salas/:slug/host */
  async salaHost(slug: string) {
    return (await hostSala(this.env, slug)).body
  }

  /** Aplica a configuração padrão (sem gravação automática, transcrição ao final). Lança em caso de falha. */
  async configurarSala(meetingId: string): Promise<{ ok: true }> {
    assertConfigured(this.env)
    await atualizarSala(this.env, meetingId, corpoConfigSala(this.env))
    return { ok: true }
  }

  /**
   * Lê todas as salas do App (todas as páginas) e aplica a configuração em cada uma.
   * Pode rodar mais de uma vez: o PATCH só repete os mesmos valores. Falhas por sala
   * são coletadas, não lançadas.
   */
  async configurarTodasAsSalas(): Promise<{
    ok: number
    falhas: { meetingId: string; erro: string }[]
  }> {
    assertConfigured(this.env)
    const porPagina = 100
    const ids = await idsDeTodasAsSalas(
      (n) => listarSalas(this.env, n, porPagina),
      porPagina,
    )
    const corpo = corpoConfigSala(this.env)
    const falhas: { meetingId: string; erro: string }[] = []
    let ok = 0
    for (const meetingId of ids) {
      try {
        await atualizarSala(this.env, meetingId, corpo)
        ok++
      } catch (e) {
        falhas.push({ meetingId, erro: e instanceof Error ? e.message : String(e) })
      }
    }
    return { ok, falhas }
  }

  /** Token novo de host para o médico entrar na sala. Lança em caso de falha. */
  async entrarComoMedico(
    meetingId: string,
  ): Promise<{ meetingId: string; authToken: string; preset: string }> {
    assertConfigured(this.env)
    const name = "Dr. Gustavo Mendes e Silva"
    const preset = this.env.HOST_PRESET || "Monochro"
    const participant = await addParticipant(this.env, meetingId, {
      name,
      presetName: preset,
      customParticipantId: makeParticipantId("host", name),
    })
    return { meetingId, authToken: participant.token, preset }
  }

  /**
   * Inicia gravação de áudio. Se já houver uma ativa (ou outra chamada iniciar ao
   * mesmo tempo), devolve a que está ativa com jaAtiva: true, nunca uma segunda.
   */
  async iniciarGravacao(
    meetingId: string,
  ): Promise<{ recordingId: string; status: string; jaAtiva: boolean }> {
    assertConfigured(this.env)
    return iniciarOuReusarGravacao({
      ativa: () => gravacaoAtiva(this.env, meetingId),
      iniciar: (comVideoConfig) =>
        iniciarGravacaoAudio(this.env, meetingId, { comVideoConfig }),
      recusaDoCorpo: (e) =>
        e instanceof RealtimeKitError && (e.status === 400 || e.status === 422),
      avisar: (msg) => console.warn(msg),
    })
  }

  /**
   * Para a gravação informada e qualquer outra ainda ativa na sala, depois encerra a
   * sessão (kick-all). Sessão inexistente não é erro.
   */
  async encerrarSessao(
    meetingId: string,
    recordingId?: string | null,
  ): Promise<{ gravacaoParada: boolean; recordingId: string | null }> {
    assertConfigured(this.env)
    return encerrarSessaoDaSala({
      recordingId,
      ativa: () => gravacaoAtiva(this.env, meetingId),
      parar: (id) => pararGravacao(this.env, id),
      expulsarTodos: () => encerrarSessaoAtiva(this.env, meetingId),
      registrar: (msg, e) => console.error(msg, e),
    })
  }

  /** = POST /internal/meetings (sem X-Internal-Secret; links de paciente/host) */
  async createInternalMeeting(input: { title?: string; hostName?: string } = {}) {
    return (await createInternalMeeting(this.env, async () => input)).body
  }
}

function rpcDoctorEmail(env: Env): string | undefined {
  return env.ALLOWED_EMAIL?.split(",")[0]?.trim() || undefined
}
