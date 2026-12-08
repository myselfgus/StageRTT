import { lazy, Suspense, useCallback, useEffect, useState } from "react"
import { useLocation, useNavigate, useParams } from "react-router-dom"
import { Copy, Loader2, LogOut, Stethoscope } from "@/lib/icones"
import {
  ApiRequestError,
  clearSession,
  doctorLoginUrl,
  fetchMe,
  joinMeetingSession,
  loadSession,
  saveSession,
} from "@/lib/api"
import { Button } from "@/components/ui/button"

const MeetingRoom = lazy(() =>
  import("@/components/MeetingRoom").then((m) => ({ default: m.MeetingRoom })),
)

const HOST_NAME = "Dr. Gustavo Mendes e Silva"

type NavState = {
  authToken?: string
  role?: "host" | "participant"
  name?: string
  shouldStartRecording?: boolean
}

/**
 * Doctor-only entry for a room created via agenda (or any known meeting id).
 * Path `/host/:id` is behind Access (not under public `/sala`).
 * Joins RealtimeKit with host preset so recording / host controls work.
 */
export function HostMeetingPage({ id }: { id?: string } = {}) {
  const params = useParams()
  const meetingId = id ?? params.meetingId ?? ""
  const navigate = useNavigate()
  const location = useLocation()
  const navState = (location.state || {}) as NavState
  const stored = meetingId ? loadSession(meetingId) : null
  const initialToken =
    (navState.role === "host" && navState.authToken) ||
    (stored?.role === "host" ? stored.authToken : null) ||
    null

  const [authToken, setAuthToken] = useState<string | null>(initialToken)
  const [loading, setLoading] = useState(!initialToken)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const patientUrl =
    typeof window !== "undefined" && meetingId
      ? `${window.location.origin}/sala/${meetingId}`
      : ""

  useEffect(() => {
    if (navState.authToken) {
      window.history.replaceState({}, document.title)
    }
  }, [navState.authToken])

  const enterAsHost = useCallback(async () => {
    if (!meetingId) {
      setError("Sala inválida")
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const me = await fetchMe()
      if (!me.authenticated) {
        window.location.href = doctorLoginUrl(`/host/${meetingId}`)
        return
      }
      const session = await joinMeetingSession({
        meetingId,
        name: HOST_NAME,
        role: "host",
      })
      saveSession({
        meetingId,
        authToken: session.authToken,
        role: "host",
        name: HOST_NAME,
        createdAt: Date.now(),
      })
      setAuthToken(session.authToken)
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        window.location.href = doctorLoginUrl(`/host/${meetingId}`)
        return
      }
      setError(err instanceof Error ? err.message : "Falha ao entrar como médico")
    } finally {
      setLoading(false)
    }
  }, [meetingId])

  useEffect(() => {
    if (initialToken) {
      setLoading(false)
      return
    }
    void enterAsHost()
  }, [enterAsHost, initialToken])

  const leave = useCallback(() => {
    clearSession()
    setAuthToken(null)
    navigate("/", { replace: true })
  }, [navigate])

  async function copyPatientLink() {
    try {
      await navigator.clipboard.writeText(patientUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* ignore */
    }
  }

  if (!meetingId) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <p className="text-muted-foreground">Sala inválida.</p>
      </div>
    )
  }

  if (loading && !authToken) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="size-8 animate-spin" aria-hidden />
        <p className="fg-eyebrow">
          Entrando como médico…
        </p>
      </div>
    )
  }

  if (error && !authToken) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-12">
        <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
          <div className="mb-3 flex items-center gap-2">
            <Stethoscope className="size-5" />
            <h1 className="fg-title text-[length:var(--text-title)]">Entrar na sala</h1>
          </div>
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" onClick={() => void enterAsHost()}>
              Tentar de novo
            </Button>
            <Button type="button" variant="outline" asChild>
              <a href={doctorLoginUrl(`/host/${meetingId}`)}>Fazer login</a>
            </Button>
          </div>
        </div>
      </div>
    )
  }

  if (!authToken) return null

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-card/80 px-4 py-2 backdrop-blur sm:px-6">
        <div className="min-w-0">
          <p className="fg-eyebrow">
            Médico · host · sala
          </p>
          <p className="truncate font-[family-name:var(--font-mono)] text-xs text-foreground/80">
            {meetingId}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={copyPatientLink}>
            <Copy className="size-3.5" />
            {copied ? "Paciente copiado" : "Link do paciente"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={leave}>
            <LogOut className="size-3.5" />
            Sair
          </Button>
        </div>
      </div>

      <Suspense
        fallback={
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-8 animate-spin" aria-hidden />
            <p className="fg-eyebrow">
              Carregando RealtimeKit…
            </p>
          </div>
        }
      >
        <MeetingRoom
          authToken={authToken}
          meetingId={meetingId}
          role="host"
          onLeave={leave}
        />
      </Suspense>
    </div>
  )
}
