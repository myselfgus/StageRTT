import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLocation, useNavigate, useParams } from "react-router-dom"
import { Copy, ExternalLink, Loader2, LogOut } from "@/lib/icones"
import {
  ApiRequestError,
  clearSession,
  fetchMeetingAccess,
  joinMeetingSession,
  loadSession,
  saveSession,
  type MeetingAccess,
} from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

const MeetingRoom = lazy(() =>
  import("@/components/MeetingRoom").then((m) => ({ default: m.MeetingRoom })),
)

type NavState = {
  authToken?: string
  role?: "host" | "participant"
  name?: string
}

const TZ = "America/Sao_Paulo"
function quandoCurto(iso?: string | null) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString("pt-BR", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
}

/** Tempo desde a entrada na sala (mm:ss). */
function Cronometro() {
  const [t0] = useState(() => Date.now())
  const [agora, setAgora] = useState(t0)
  useEffect(() => {
    const i = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(i)
  }, [])
  const s = Math.floor((agora - t0) / 1000)
  const mm = String(Math.floor(s / 60)).padStart(2, "0")
  const ss = String(s % 60).padStart(2, "0")
  return <span className="font-[family-name:var(--font-mono)] text-xs tabular-nums text-muted-foreground">{mm}:{ss}</span>
}

export function MeetingPage({ id, nome }: { id?: string; nome?: string } = {}) {
  const params = useParams()
  const meetingId = id ?? params.meetingId ?? ""
  const location = useLocation()
  const navigate = useNavigate()
  const navState = (location.state || {}) as NavState

  const stored = useMemo(
    () => (meetingId ? loadSession(meetingId) : null),
    [meetingId],
  )

  // Paciente nunca reaproveita um token guardado sem passar de novo pela verificação
  // da consulta: o token guardado só vale direto para o médico (host).
  const [authToken, setAuthToken] = useState<string | null>(
    navState.authToken || (stored?.role === "host" ? stored.authToken : null),
  )
  const [name, setName] = useState(nome || navState.name || stored?.name || "")
  const nomeConhecido = !!(nome || navState.name || stored?.name)
  const [role, setRole] = useState<"host" | "participant">(
    navState.role || stored?.role || "participant",
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [access, setAccess] = useState<MeetingAccess | null>(null)
  const [accessLoading, setAccessLoading] = useState(true)
  // Falha ao verificar a consulta (erro de rede, 503): nunca é tratado como liberado
  const [unavailable, setUnavailable] = useState(false)
  const quisEntrar = useRef(false)
  const eraEspera = useRef(false)
  // Paciente que já estava na sala (recarregou a página): entra de novo sozinho se liberado
  const retomar = useRef(!navState.authToken && stored?.role === "participant")

  const shareUrl =
    typeof window !== "undefined" && meetingId
      ? `${window.location.origin}/sala/${meetingId}`
      : ""

  useEffect(() => {
    if (navState.authToken) {
      window.history.replaceState({}, document.title)
    }
  }, [navState.authToken])

  useEffect(() => {
    if (!meetingId || authToken) {
      setAccessLoading(false)
      return
    }
    setAccessLoading(true)
    fetchMeetingAccess(meetingId)
      .then((a) => {
        setAccess(a)
        setUnavailable(false)
      })
      .catch(() => setUnavailable(true))
      .finally(() => setAccessLoading(false))
  }, [meetingId, authToken])

  const aguardando = Boolean(access?.aguardandoMedico) && !unavailable
  const esperando = !authToken && (aguardando || unavailable)

  // Enquanto espera o médico ou a verificação, confere de novo a cada 10 s
  useEffect(() => {
    if (!esperando || !meetingId) return
    const i = setInterval(() => {
      fetchMeetingAccess(meetingId)
        .then((a) => {
          setAccess(a)
          setUnavailable(false)
        })
        .catch(() => setUnavailable(true))
    }, 10_000)
    return () => clearInterval(i)
  }, [esperando, meetingId])

  // Quando a consulta libera depois da espera, entra sozinho se o nome já é conhecido
  useEffect(() => {
    if (esperando) {
      eraEspera.current = true
      return
    }
    if ((!eraEspera.current && !retomar.current) || authToken || loading) return
    if (unavailable || !access) return
    if (access.allowed && !access.roomClosed && !access.aguardandoMedico) {
      eraEspera.current = false
      retomar.current = false
      if (nomeConhecido || quisEntrar.current) void entrar()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esperando, access, authToken, unavailable])

  const goToEnded = useCallback(
    (reason: "left" | "ended" | "error" = "left") => {
      clearSession()
      setAuthToken(null)
      if (!meetingId) {
        navigate("/", { replace: true })
        return
      }
      navigate(`/sala/${meetingId}/encerrada`, {
        replace: true,
        state: { role, name, reason },
      })
    },
    [meetingId, navigate, role, name],
  )

  function joinAsGuest(e: React.FormEvent) {
    e.preventDefault()
    void entrar()
  }

  async function entrar() {
    if (!meetingId) return
    quisEntrar.current = true
    setLoading(true)
    setError(null)
    try {
      const session = await joinMeetingSession({
        meetingId,
        name: name.trim(),
        role: "participant",
      })
      saveSession({
        meetingId,
        authToken: session.authToken,
        role: "participant",
        name: name.trim(),
        createdAt: Date.now(),
      })
      setRole("participant")
      setAuthToken(session.authToken)
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "room_closed") {
        setAccess({ allowed: false, roomClosed: true, title: err.title })
        setError(null)
      } else if (err instanceof ApiRequestError && err.code === "payment_required") {
        setAccess({
          allowed: false,
          payUrl: err.payUrl,
          paymentStatus: err.paymentStatus,
          amountLabel: err.amountLabel,
          title: err.title,
        })
        setError(null)
      } else if (err instanceof ApiRequestError && err.code === "aguardando_medico") {
        setAccess({ allowed: false, aguardandoMedico: true, title: err.title })
        setUnavailable(false)
        setError(null)
      } else if (err instanceof ApiRequestError && err.code === "verificacao_indisponivel") {
        setUnavailable(true)
        setError(null)
      } else {
        setError(err instanceof Error ? err.message : "Falha ao entrar")
      }
    } finally {
      setLoading(false)
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl)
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

  if (!authToken) {
    const fechada = Boolean(access?.roomClosed)
    const needsPay = access && access.allowed === false && !fechada
    const quando = quandoCurto(access?.startsAt)

    if (unavailable) {
      return (
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-6 py-12">
          <p className="fg-eyebrow">Teleconsulta</p>
          <h1 className="font-display text-[36px] leading-[1.05]">Não foi possível verificar a sua consulta</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Estamos tentando de novo a cada 10 segundos. Se continuar assim, fale com o Dr. Gustavo pelo WhatsApp.
          </p>
          <div className="mt-2 grid gap-2.5">
            <Button type="button" size="lg" variant="outline" asChild>
              <a href="https://wa.me/5511987065632">Falar no WhatsApp</a>
            </Button>
          </div>
        </div>
      )
    }

    if (aguardando) {
      return (
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-6 py-12">
          <p className="fg-eyebrow">Teleconsulta{quando ? ` · ${quando}` : ""}</p>
          <h1 className="font-display text-[36px] leading-[1.05]">Aguardando o médico abrir a consulta</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Assim que o Dr. Gustavo abrir a consulta, a sala abre automaticamente. Pode deixar esta página aberta.
          </p>
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <span className="fg-eyebrow">Verificando…</span>
          </div>
        </div>
      )
    }

    if (fechada) {
      return (
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-6 py-12">
          <p className="fg-eyebrow">Teleconsulta{quando ? ` · ${quando}` : ""}</p>
          <h1 className="font-display text-[36px] leading-[1.05]">Sala fechada</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            O Dr. Gustavo fechou a sala deste horário. Se você precisa falar com ele, use o WhatsApp ou a sua página.
          </p>
          <div className="mt-2 grid gap-2.5">
            <Button type="button" size="lg" asChild>
              <a href="https://paciente.exemplo.com">Ir para a minha página</a>
            </Button>
            <Button type="button" size="lg" variant="outline" asChild>
              <a href="https://wa.me/5511987065632">Falar no WhatsApp</a>
            </Button>
          </div>
        </div>
      )
    }

    return (
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <Card>
          <CardHeader>
            <p className="fg-eyebrow">Teleconsulta</p>
            <CardTitle>
              {needsPay ? "Falta o pagamento" : quando || "Sua consulta"}
            </CardTitle>
            <CardDescription>
              {needsPay ? (
                <>
                  {quando || access?.title || "Consulta"}
                  {access?.amountLabel ? ` · ${access.amountLabel}` : ""}
                </>
              ) : (
                "com Dr. Gustavo"
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {accessLoading ? (
              <div className="flex items-center gap-2 py-6 text-muted-foreground">
                <Loader2 className="size-5 animate-spin" />
                <span className="fg-eyebrow">Abrindo…</span>
              </div>
            ) : needsPay ? (
              <div className="flex flex-col gap-4">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  A sala abre sozinha quando o pagamento é confirmado. Se já pagou, espere alguns segundos e toque em “Já paguei”.
                </p>
                {access?.payUrl && (
                  <Button type="button" size="lg" asChild>
                    <a href={access.payUrl}>
                      {access.amountLabel ? `Pagar ${access.amountLabel}` : "Pagar"}
                      <ExternalLink className="size-4" />
                    </a>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setAccessLoading(true)
                    fetchMeetingAccess(meetingId)
                      .then((a) => {
                        setAccess(a)
                        setUnavailable(false)
                      })
                      .catch(() => setUnavailable(true))
                      .finally(() => setAccessLoading(false))
                  }}
                >
                  Já paguei
                </Button>
                <a className="text-center text-xs text-muted-foreground underline underline-offset-4" href="https://wa.me/5511987065632">
                  Falar no WhatsApp
                </a>
              </div>
            ) : (
              <form className="flex flex-col gap-4" onSubmit={joinAsGuest}>
                {nomeConhecido ? (
                  <p className="text-sm text-muted-foreground">
                    Entrando como <span className="text-foreground">{name}</span>
                  </p>
                ) : (
                  <label className="flex flex-col gap-2">
                    <span className="fg-field-label">Seu nome</span>
                    <Input
                      required
                      minLength={2}
                      maxLength={80}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Nome"
                      autoFocus
                    />
                  </label>
                )}
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                <Button type="submit" size="lg" disabled={loading}>
                  {loading ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Entrando…
                    </>
                  ) : (
                    "Entrar na sala"
                  )}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  Microfone e câmera podem ser trocados dentro da sala.
                </p>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-card/80 px-4 py-2 backdrop-blur sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <p className="truncate text-sm">
            {role === "host" ? "Consulta" : "Consulta · Dr. Gustavo"}
          </p>
          <Cronometro />
        </div>
        <div className="flex items-center gap-2">
          {role === "host" && (
            <Button type="button" variant="outline" size="sm" onClick={copyLink}>
              <Copy className="size-3.5" />
              {copied ? "Copiado" : "Copiar link"}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => goToEnded("left")}
          >
            <LogOut className="size-3.5" />
            Sair
          </Button>
        </div>
      </div>

      <Suspense
        fallback={
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-8 animate-spin" aria-hidden />
            <p className="fg-eyebrow">Abrindo a sala…</p>
          </div>
        }
      >
        <MeetingRoom
          authToken={authToken}
          meetingId={meetingId}
          role={role}
          onLeave={() => goToEnded("left")}
        />
      </Suspense>
    </div>
  )
}
