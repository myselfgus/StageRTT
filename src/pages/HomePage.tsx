import { useCallback, useEffect, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  ArrowRight,
  CalendarDays,
  Copy,
  ExternalLink,
  Loader2,
  LogOut,
  RefreshCw,
  Stethoscope,
  Video,
} from "@/lib/icones"
import {
  ApiRequestError,
  createMeetingSession,
  doctorLoginUrl,
  fetchActiveSessions,
  fetchHealth,
  saveSession,
  type ActiveSession,
  type HealthResponse,
} from "@/lib/api"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

const TZ = "America/Sao_Paulo"
const AGENDA_URL = "https://agenda.exemplo.com"

function fmtWhen(iso: string) {
  const d = new Date(iso)
  return {
    day: d.toLocaleDateString("pt-BR", {
      timeZone: TZ,
      weekday: "short",
      day: "2-digit",
      month: "short",
    }),
    time: d.toLocaleTimeString("pt-BR", {
      timeZone: TZ,
      hour: "2-digit",
      minute: "2-digit",
    }),
  }
}

function sessionPhase(s: ActiveSession, now = Date.now()) {
  const start = new Date(s.starts_at).getTime()
  const end = new Date(s.ends_at).getTime()
  if (now >= start && now <= end) return "live" as const
  if (now < start && start - now < 60 * 60 * 1000) return "soon" as const
  if (now < start) return "upcoming" as const
  return "past" as const
}

/**
 * Doctor-only console. Patients never land here — they use /sala/{id} only.
 * Worker also redirects unauthenticated `/` → /auth/login.
 */
export function HomePage() {
  const navigate = useNavigate()
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [name, setName] = useState("Dr. Gustavo Mendes e Silva")
  const [title, setTitle] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shareUrl, setShareUrl] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)

  const [sessions, setSessions] = useState<ActiveSession[]>([])
  const [sessionsLoading, setSessionsLoading] = useState(true)
  const [sessionsError, setSessionsError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true)
    setSessionsError(null)
    try {
      const data = await fetchActiveSessions()
      setSessions(data.sessions || [])
      if (data.error || data.warning) {
        setSessionsError(data.error || data.warning || null)
      }
    } catch (e) {
      setSessionsError(e instanceof Error ? e.message : "Falha ao carregar")
      setSessions([])
    } finally {
      setSessionsLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchHealth()
      .then((h) => {
        setHealth(h)
        if (!h.doctor?.email && h.doctorAuth === "oidc") {
          window.location.href = doctorLoginUrl("/")
          return
        }
        void loadSessions()
      })
      .catch(() => {
        window.location.href = doctorLoginUrl("/")
      })
      .finally(() => setChecking(false))
  }, [loadSessions])

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setShareUrl(null)
    setLoading(true)

    try {
      const session = await createMeetingSession({
        hostName: name.trim() || "Dr. Gustavo Mendes e Silva",
        title: title.trim() || undefined,
      })
      saveSession({
        meetingId: session.meetingId,
        authToken: session.authToken,
        role: "host",
        name: name.trim() || "Dr. Gustavo Mendes e Silva",
        createdAt: Date.now(),
      })
      const url = `${window.location.origin}/sala/${session.meetingId}`
      setShareUrl(url)
      navigate(`/host/${session.meetingId}`, {
        state: {
          authToken: session.authToken,
          role: "host",
          name: name.trim() || "Dr. Gustavo Mendes e Silva",
        },
      })
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        window.location.href = doctorLoginUrl("/")
        return
      }
      setError(err instanceof Error ? err.message : "Falha ao criar sala")
    } finally {
      setLoading(false)
    }
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 1800)
    } catch {
      /* ignore */
    }
  }

  if (checking || !health?.doctor?.email) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="size-8 animate-spin" aria-hidden />
        <p className="fg-eyebrow">
          Entrando…
        </p>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-10 px-4 py-10 sm:px-6 sm:py-14">
      <section className="animate-fade-up max-w-2xl">
        <p className="fg-eyebrow">
          Área do médico
        </p>
        <h1 className="font-display mt-3 text-balance">
          Teleconsulta
        </h1>
        <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
          Crie uma sala ou entre nas consultas da agenda.
        </p>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <Card className="animate-fade-up animation-delay-150">
          <CardHeader>
            <CardTitle>Nova sala avulsa</CardTitle>
            <CardDescription>
              Fora da agenda.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="flex flex-col gap-4" onSubmit={onSubmit}>
              <label className="flex flex-col gap-2">
                <span className="fg-field-label">
                  Seu nome na chamada
                </span>
                <Input
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="fg-field-label">
                  Título (opcional)
                </span>
                <Input
                  maxLength={120}
                  placeholder="Retorno — nome do paciente"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>

              {error && (
                <p
                  role="alert"
                  className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
                >
                  {error}
                </p>
              )}

              <Button type="submit" size="lg" disabled={loading} className="mt-2">
                {loading ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Criando…
                  </>
                ) : (
                  <>
                    <Video className="size-4" />
                    Criar e entrar
                    <ArrowRight className="size-4" />
                  </>
                )}
              </Button>

              {shareUrl && (
                <div className="rounded-xl border border-border bg-secondary/40 px-4 py-3 text-sm">
                  <p className="fg-eyebrow">
                    Link do paciente (público)
                  </p>
                  <p className="mt-1 break-all font-emphasis">{shareUrl}</p>
                </div>
              )}
            </form>
          </CardContent>
        </Card>

        <aside className="animate-fade-up animation-delay-300 flex flex-col gap-4">
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <p className="fg-eyebrow">
              Sessão
            </p>
            <p className="mt-1 font-emphasis">{health.doctor.email}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" asChild>
                <a href={AGENDA_URL} target="_blank" rel="noreferrer">
                  <CalendarDays className="size-3.5" />
                  Agenda
                </a>
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <a href="/auth/logout">
                  <LogOut className="size-3.5" />
                  Sair
                </a>
              </Button>
            </div>
          </div>
        </aside>
      </div>

      {/* Active sessions from agenda */}
      <section className="animate-fade-up animation-delay-300">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="fg-eyebrow">
              Da agenda
            </p>
            <h2 className="fg-title text-[length:var(--text-title)] mt-1">Consultas ativas</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Próximos 14 dias.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={sessionsLoading}
            onClick={() => void loadSessions()}
          >
            {sessionsLoading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            Atualizar
          </Button>
        </div>

        {sessionsError && (
          <p
            role="alert"
            className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          >
            {sessionsError}
          </p>
        )}

        {sessionsLoading && sessions.length === 0 ? (
          <div className="flex items-center gap-2 py-10 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
            <span className="fg-eyebrow">
              Carregando…
            </span>
          </div>
        ) : sessions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-4 py-12 text-center">
            <p className="fg-title text-[length:var(--text-title)]">Nenhuma sala ativa</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Nenhuma sala na agenda.
            </p>
            <Button type="button" variant="outline" className="mt-4" asChild>
              <a href={AGENDA_URL} target="_blank" rel="noreferrer">
                <CalendarDays className="size-4" />
                Abrir agenda
              </a>
            </Button>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {sessions.map((s) => {
              const when = fmtWhen(s.starts_at)
              const end = fmtWhen(s.ends_at)
              const phase = sessionPhase(s)
              const hostPath = s.host_url
                ? new URL(s.host_url).pathname
                : s.meeting_id
                  ? `/host/${s.meeting_id}`
                  : null
              return (
                <li
                  key={s.id}
                  className="rounded-2xl border border-border bg-card p-4 shadow-card sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-[family-name:var(--font-mono)] text-sm tabular-nums">
                          {when.day} · {when.time}–{end.time}
                        </span>
                        <PhasePill phase={phase} status={s.status} />
                      </div>
                      <p className="fg-title text-[length:var(--text-title)] mt-1">
                        {s.title}
                      </p>
                      {(s.person_name || s.person_email) && (
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          {[s.person_name, s.person_email]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      )}
                      {s.meeting_id && (
                        <p className="mt-1 font-[family-name:var(--font-mono)] text-[10px] text-muted-foreground">
                          {s.meeting_id}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {hostPath && (
                        <Button type="button" size="sm" asChild>
                          <Link to={hostPath}>
                            <Stethoscope className="size-3.5" />
                            Entrar
                          </Link>
                        </Button>
                      )}
                      {s.patient_url && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void copyText(s.id, s.patient_url!)
                            }
                          >
                            <Copy className="size-3.5" />
                            {copiedId === s.id ? "Copiado" : "Link do paciente"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            asChild
                          >
                            <a
                              href={s.patient_url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <ExternalLink className="size-3.5" />
                              /sala
                            </a>
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function PhasePill({
  phase,
  status,
}: {
  phase: "live" | "soon" | "upcoming" | "past"
  status: string
}) {
  const label =
    phase === "live"
      ? "agora"
      : phase === "soon"
        ? "em breve"
        : phase === "past"
          ? "encerrou"
          : status === "confirmed"
            ? "confirmado"
            : "agendado"
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 font-[family-name:var(--font-mono)] text-[10px] tracking-wide uppercase",
        phase === "live" && "bg-success/15 text-success",
        phase === "soon" && "bg-foreground text-background",
        phase === "upcoming" && "bg-secondary text-muted-foreground",
        phase === "past" && "bg-muted text-muted-foreground",
      )}
    >
      {label}
    </span>
  )
}
