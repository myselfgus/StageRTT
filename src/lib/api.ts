export type HealthResponse = {
  ok: boolean
  service: string
  configured: boolean
  siteName: string
  requiresAccessPin: boolean
  doctorAuth?: "oidc" | "pin" | "open"
  doctor?: { email: string } | null
  recordOnStart?: boolean
  r2Recordings?: { bucket: string; path: string } | null
}

export type MeResponse = {
  authenticated: boolean
  email?: string
  role?: "doctor" | null
}

export type SessionResponse = {
  meetingId: string
  title?: string
  role: "host" | "participant"
  authToken: string
  preset: string
  joinPath: string
  shouldStartRecording?: boolean
  loginPath?: string
}

export type ApiError = {
  error: string
  details?: string[]
  loginPath?: string
  code?: string
  payUrl?: string | null
  paymentStatus?: string | null
  amountLabel?: string | null
  title?: string | null
}

export class ApiRequestError extends Error {
  status: number
  loginPath?: string
  code?: string
  payUrl?: string | null
  paymentStatus?: string | null
  amountLabel?: string | null
  title?: string | null
  constructor(
    message: string,
    status: number,
    extra?: {
      loginPath?: string
      code?: string
      payUrl?: string | null
      paymentStatus?: string | null
      amountLabel?: string | null
      title?: string | null
    },
  ) {
    super(message)
    this.name = "ApiRequestError"
    this.status = status
    this.loginPath = extra?.loginPath
    this.code = extra?.code
    this.payUrl = extra?.payUrl
    this.paymentStatus = extra?.paymentStatus
    this.amountLabel = extra?.amountLabel
    this.title = extra?.title
  }
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T & ApiError
  if (!res.ok) {
    const msg =
      (data as ApiError).error ||
      (data as ApiError).details?.join(", ") ||
      `HTTP ${res.status}`
    throw new ApiRequestError(msg, res.status, {
      loginPath: data.loginPath,
      code: data.code,
      payUrl: data.payUrl,
      paymentStatus: data.paymentStatus,
      amountLabel: data.amountLabel,
      title: data.title,
    })
  }
  return data
}

export type MeetingAccess = {
  allowed: boolean
  source?: string
  payUrl?: string | null
  paymentStatus?: string | null
  amountLabel?: string | null
  title?: string | null
  startsAt?: string | null
  requirePayment?: boolean
  /** O médico fechou a sala deste horário */
  roomClosed?: boolean
  /** O médico ainda não abriu a consulta */
  aguardandoMedico?: boolean
  code?: string
}

export async function fetchMeetingAccess(
  meetingId: string,
): Promise<MeetingAccess> {
  const res = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}/access`, {
    credentials: "include",
  })
  return parseJson<MeetingAccess>(res)
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health", { credentials: "include" })
  return parseJson<HealthResponse>(res)
}

export async function fetchMe(): Promise<MeResponse> {
  const res = await fetch("/api/me", { credentials: "include" })
  return parseJson<MeResponse>(res)
}

export type ActiveSession = {
  id: string
  title: string
  person_name: string
  person_email: string
  starts_at: string
  ends_at: string
  status: string
  meeting_id: string
  patient_url: string | null
  host_url: string | null
  payment_status?: string | null
  pay_url?: string | null
  patient_can_join?: boolean
  amount_label?: string | null
}

export async function fetchActiveSessions(): Promise<{
  sessions: ActiveSession[]
  error?: string
  warning?: string
}> {
  const res = await fetch("/api/sessions", { credentials: "include" })
  return parseJson<{
    sessions: ActiveSession[]
    error?: string
    warning?: string
  }>(res)
}

export async function createMeetingSession(input: {
  hostName: string
  title?: string
  accessPin?: string
}): Promise<SessionResponse> {
  const res = await fetch("/api/meetings", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  return parseJson<SessionResponse>(res)
}

export async function joinMeetingSession(input: {
  meetingId: string
  name: string
  role: "host" | "participant"
  accessPin?: string
}): Promise<SessionResponse> {
  const res = await fetch("/api/meetings/join", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  return parseJson<SessionResponse>(res)
}

const STORAGE_KEY = "dr-teleconsulta:session"

export type StoredSession = {
  meetingId: string
  authToken: string
  role: "host" | "participant"
  name: string
  createdAt: number
}

export function saveSession(session: StoredSession): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session))
  } catch {
    /* ignore */
  }
}

export function loadSession(meetingId: string): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as StoredSession
    if (data.meetingId !== meetingId) return null
    if (Date.now() - data.createdAt > 12 * 60 * 60 * 1000) {
      sessionStorage.removeItem(STORAGE_KEY)
      return null
    }
    return data
  } catch {
    return null
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

export function doctorLoginUrl(returnTo = "/"): string {
  const q = new URLSearchParams({ returnTo })
  return `/auth/login?${q.toString()}`
}
