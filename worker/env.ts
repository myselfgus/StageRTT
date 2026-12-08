export interface Env {
  ASSETS: Fetcher
  /** Service binding → dr-agenda (active meetings list) */
  AGENDA?: Fetcher
  /** Service binding → dr-clientes (entrypoint ClientesRPC) */
  CLIENTES?: ClientesRpc
  /**
   * Either:
   * - API Token (Bearer) with Realtime / Realtime Admin, or
   * - Global API Key (paired with CLOUDFLARE_API_EMAIL via X-Auth-*).
   */
  CLOUDFLARE_API_TOKEN: string
  /** Required when CLOUDFLARE_API_TOKEN is a Global API Key. */
  CLOUDFLARE_API_EMAIL?: string
  CLOUDFLARE_ACCOUNT_ID: string
  REALTIMEKIT_APP_ID: string
  /** Optional gate for creating rooms when OIDC is off. */
  ACCESS_PIN?: string
  HOST_PRESET: string
  PARTICIPANT_PRESET: string
  SITE_NAME: string
  /**
   * Auto-start recording when host joins the room (via Start Recording API + storage_config).
   * Default: on. Set to "false" to disable.
   */
  RECORD_ON_START?: string
  /** Idioma da transcrição das salas (padrão pt-BR). */
  TRANSCRIPTION_LANGUAGE?: string
  /** R2 bucket for external recording copy (S3 API). */
  R2_RECORDINGS_BUCKET?: string
  R2_ACCESS_KEY_ID?: string
  R2_SECRET_ACCESS_KEY?: string
  R2_RECORDINGS_PATH?: string

  // ── Doctor auth (Cloudflare Access OIDC SaaS app — same as inbox-audio/dr-admin)
  OIDC_ISSUER?: string
  OIDC_CLIENT_ID?: string
  OIDC_CLIENT_SECRET?: string
  /** Fixed callback URL registered in Zero Trust. If empty, uses request origin. */
  REDIRECT_URI?: string
  /** Comma-separated allowlist, e.g. "1@exemplo.org" */
  ALLOWED_EMAIL?: string
  /** HMAC secret for session cookies. Falls back to OIDC_CLIENT_SECRET. */
  SESSION_SECRET?: string
  /** Cloudflare Access team domain, e.g. voither.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN?: string
  /** AUD of the self-hosted Access app protecting tele.exemplo.com */
  ACCESS_AUD?: string
  /** Shared secret for service-binding calls from dr-agenda */
  INTERNAL_API_SECRET?: string
  /** Public base URL for patient join links */
  PUBLIC_BASE_URL?: string
}

/** Subset of dr-clientes ClientesRPC used here. */
export type CampoSala = "cpf" | "nascimento" | "cep" | "nome"

export interface ClientesRpc {
  salaPorSlug(slug: string): Promise<{ meetingId: string; nome: string } | null>
  desafioSala(slug: string): Promise<{ campo: CampoSala } | null>
  verificarSala(
    slug: string,
    campo: CampoSala,
    valor: string,
  ): Promise<{ ok: true; meetingId: string } | { ok: false; bloqueado: boolean }>
  joinToken(
    meetingId: string,
  ): Promise<{ token: string; name: string; userId: string } | null>
}

export function assertConfigured(env: Env): void {
  const missing = (
    [
      ["CLOUDFLARE_API_TOKEN", env.CLOUDFLARE_API_TOKEN],
      ["CLOUDFLARE_ACCOUNT_ID", env.CLOUDFLARE_ACCOUNT_ID],
      ["REALTIMEKIT_APP_ID", env.REALTIMEKIT_APP_ID],
    ] as const
  ).filter(([, v]) => !v || !String(v).trim())

  if (missing.length) {
    throw new ConfigError(
      `RealtimeKit não configurado. Defina: ${missing.map(([k]) => k).join(", ")}`,
    )
  }
}

export function hasR2RecordingStorage(env: Env): boolean {
  return Boolean(
    env.R2_ACCESS_KEY_ID?.trim() &&
      env.R2_SECRET_ACCESS_KEY?.trim() &&
      (env.R2_RECORDINGS_BUCKET?.trim() || "audiocalls"),
  )
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConfigError"
  }
}
