/**
 * Server-side RealtimeKit REST client.
 *
 * API base:
 *   https://api.cloudflare.com/client/v4/accounts/{account_id}/realtime/kit/{app_id}
 *
 * Auth (either):
 *   - Bearer API Token with Realtime / Realtime Admin
 *   - X-Auth-Email + X-Auth-Key (Global API Key)
 *
 * Response envelope uses `data` (RealtimeKit), not classic CF `result`.
 * Never call these endpoints from the browser.
 */

import { hasR2RecordingStorage, type Env } from "./env"
import { corpoConfigSala, gravacaoEstaAtiva } from "./regras"

type KitEnvelope<T> = {
  success: boolean
  errors?: Array<{ code?: number; message: string }>
  messages?: unknown[]
  /** RealtimeKit shape */
  data?: T
  /** Classic Cloudflare shape (fallback) */
  result?: T
}

export type MeetingResult = {
  id: string
  title?: string
  status?: string
  created_at?: string
  record_on_start?: boolean
}

export type ParticipantResult = {
  id: string
  name?: string
  /** Client SDK auth token — mint fresh per session; do not reuse. */
  token: string
  preset_name?: string
  custom_participant_id?: string
}

export type RecordingResult = {
  id: string
  status?: string
  download_url?: string
  output_file_name?: string
  err_message?: string
  meeting_id?: string
  session_id?: string | null
}

function baseUrl(env: Env): string {
  return `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/realtime/kit/${env.REALTIMEKIT_APP_ID}`
}

function authHeaders(env: Env): HeadersInit {
  const token = env.CLOUDFLARE_API_TOKEN.trim()
  const email = env.CLOUDFLARE_API_EMAIL?.trim()

  if (email) {
    return {
      "X-Auth-Email": email,
      "X-Auth-Key": token,
      "Content-Type": "application/json",
    }
  }

  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  }
}

type Paging = { total_count?: number; start_offset?: number; end_offset?: number }

async function kitFetch<T>(
  env: Env,
  path: string,
  init?: RequestInit,
): Promise<T> {
  return (await kitFetchComPaging<T>(env, path, init)).data
}

/** Igual a kitFetch, mas devolve também `paging` (listagens). */
async function kitFetchComPaging<T>(
  env: Env,
  path: string,
  init?: RequestInit,
): Promise<{ data: T; paging?: Paging }> {
  const res = await fetch(`${baseUrl(env)}${path}`, {
    ...init,
    headers: {
      ...authHeaders(env),
      ...(init?.headers ?? {}),
    },
  })

  let body: (KitEnvelope<T> & { paging?: Paging }) | null = null
  try {
    body = (await res.json()) as KitEnvelope<T> & { paging?: Paging }
  } catch {
    throw new RealtimeKitError(
      `RealtimeKit respondeu ${res.status} sem JSON válido`,
      res.status,
    )
  }

  if (!res.ok || !body.success) {
    const errObj = body as KitEnvelope<T> & {
      error?: { message?: string }
    }
    const msg =
      body.errors?.map((e) => e.message).join("; ") ||
      errObj.error?.message ||
      `RealtimeKit HTTP ${res.status}`
    throw new RealtimeKitError(msg, res.status)
  }

  const payload = body.data ?? body.result
  if (payload === undefined || payload === null) {
    throw new RealtimeKitError("RealtimeKit respondeu sem data/result", 502)
  }

  return { data: payload, paging: body.paging }
}

export class RealtimeKitError extends Error {
  status: number
  constructor(message: string, status = 502) {
    super(message)
    this.name = "RealtimeKitError"
    this.status = status
  }
}

/** Cloudflare R2 storage_config for Start Recording API. */
export function buildR2StorageConfig(env: Env): Record<string, string> | null {
  if (!hasR2RecordingStorage(env)) return null
  const bucket = (env.R2_RECORDINGS_BUCKET || "audiocalls").trim()
  const path = (env.R2_RECORDINGS_PATH || "teleconsulta").trim().replace(/\/$/, "")
  return {
    type: "cloudflare",
    access_key: env.R2_ACCESS_KEY_ID!.trim(),
    secret: env.R2_SECRET_ACCESS_KEY!.trim(),
    bucket,
    path: path ? `${path}/` : "/",
    account_id: env.CLOUDFLARE_ACCOUNT_ID.trim(),
  }
}

export async function createMeeting(
  env: Env,
  title: string,
): Promise<MeetingResult> {
  // Toda sala nasce sem gravação automática; a gravação só começa por RPC.
  return kitFetch<MeetingResult>(env, "/meetings", {
    method: "POST",
    body: JSON.stringify({
      title: title.slice(0, 256),
      ...corpoConfigSala(env),
    }),
  })
}

export type ConfigSalaBody = {
  record_on_start?: boolean
  transcribe_on_end?: boolean
  session_keep_alive_time_in_secs?: number
  ai_config?: {
    transcription: {
      language: string
      keywords?: string[]
      profanity_filter?: boolean
    }
  }
}

/** PATCH /meetings/{id}: atualiza a configuração da sala. */
export async function atualizarSala(
  env: Env,
  meetingId: string,
  body: ConfigSalaBody,
): Promise<MeetingResult> {
  return kitFetch<MeetingResult>(env, `/meetings/${encodeURIComponent(meetingId)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  })
}

/** GET /meetings paginado; devolve também `paging`. */
export async function listarSalas(
  env: Env,
  pageNo: number,
  perPage: number,
): Promise<{ data: MeetingResult[]; paging?: Paging }> {
  return kitFetchComPaging<MeetingResult[]>(
    env,
    `/meetings?page_no=${pageNo}&per_page=${perPage}`,
    { method: "GET" },
  )
}

/** Gravação em andamento (INVOKED, RECORDING ou PAUSED); null se não houver. */
export async function gravacaoAtiva(
  env: Env,
  meetingId: string,
): Promise<RecordingResult | null> {
  try {
    const rec = await kitFetch<RecordingResult>(
      env,
      `/recordings/active-recording/${encodeURIComponent(meetingId)}`,
      { method: "GET" },
    )
    return gravacaoEstaAtiva(rec.status) ? rec : null
  } catch (err) {
    if (err instanceof RealtimeKitError && err.status === 404) return null
    throw err
  }
}

/** Inicia gravação só de áudio (AAC estéreo), com R2 quando configurado. */
export async function iniciarGravacaoAudio(
  env: Env,
  meetingId: string,
  opts: { comVideoConfig: boolean },
): Promise<RecordingResult> {
  const storage = buildR2StorageConfig(env)
  // allow_multiple_recordings false: a própria API recusa uma segunda gravação na mesma sala
  const body: Record<string, unknown> = { meeting_id: meetingId, allow_multiple_recordings: false }
  if (storage) body.storage_config = storage
  body.audio_config = { codec: "AAC", channel: "stereo", export_file: true }
  if (opts.comVideoConfig) body.video_config = { export_file: false }
  return kitFetch<RecordingResult>(env, "/recordings", {
    method: "POST",
    body: JSON.stringify(body),
  })
}

/** PUT /recordings/{id} com action stop. */
export async function pararGravacao(
  env: Env,
  recordingId: string,
): Promise<RecordingResult> {
  return kitFetch<RecordingResult>(env, `/recordings/${encodeURIComponent(recordingId)}`, {
    method: "PUT",
    body: JSON.stringify({ action: "stop" }),
  })
}

/** Remove todos os participantes e encerra a sessão ativa da sala. */
export async function encerrarSessaoAtiva(
  env: Env,
  meetingId: string,
): Promise<unknown> {
  return kitFetch<unknown>(
    env,
    `/meetings/${encodeURIComponent(meetingId)}/active-session/kick-all`,
    { method: "POST" },
  )
}

export async function addParticipant(
  env: Env,
  meetingId: string,
  input: {
    name: string
    presetName: string
    customParticipantId: string
  },
): Promise<ParticipantResult> {
  const result = await kitFetch<ParticipantResult & { authToken?: string }>(
    env,
    `/meetings/${encodeURIComponent(meetingId)}/participants`,
    {
      method: "POST",
      body: JSON.stringify({
        name: input.name.slice(0, 256),
        preset_name: input.presetName,
        custom_participant_id: input.customParticipantId.slice(0, 128),
      }),
    },
  )

  const token = result.token || result.authToken
  if (!token) {
    throw new RealtimeKitError(
      "Participante criado sem token de autenticação",
      502,
    )
  }

  return { ...result, token }
}

/**
 * Start composite recording with optional R2 storage_config.
 * Docs: https://developers.cloudflare.com/realtime/realtimekit/recording-guide/custom-cloud-storage/
 */
export async function startRecording(
  env: Env,
  meetingId: string,
): Promise<RecordingResult> {
  const storage = buildR2StorageConfig(env)
  const body: Record<string, unknown> = {
    meeting_id: meetingId,
  }
  if (storage) {
    body.storage_config = storage
  }

  return kitFetch<RecordingResult>(env, "/recordings", {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function listRecordings(
  env: Env,
  meetingId?: string,
): Promise<RecordingResult[]> {
  const q = meetingId
    ? `?meeting_id=${encodeURIComponent(meetingId)}&per_page=20`
    : "?per_page=20"
  const data = await kitFetch<RecordingResult[] | { recordings?: RecordingResult[] }>(
    env,
    `/recordings${q}`,
    { method: "GET" },
  )
  if (Array.isArray(data)) return data
  return data.recordings ?? []
}

/** Safe id for custom_participant_id (alphanumeric + dash). */
export function makeParticipantId(role: string, name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
  const rand = crypto.randomUUID().slice(0, 8)
  return `${role}-${slug || "user"}-${rand}`
}
