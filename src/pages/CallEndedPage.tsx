import { useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router-dom"
import { Loader2, PhoneOff, RotateCcw } from "@/lib/icones"
import {
  ApiRequestError,
  joinMeetingSession,
  saveSession,
  type StoredSession,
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

type NavState = {
  role?: "host" | "participant"
  name?: string
  reason?: "left" | "ended" | "error"
}

/**
 * Post-call destination for patients (and optional host).
 * Never dumps the patient on the doctor "create room" home.
 */
export function CallEndedPage() {
  const { meetingId = "" } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const navState = (location.state || {}) as NavState

  const initialRole = navState.role ?? "participant"
  const [name, setName] = useState(navState.name ?? "")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [role] = useState<"host" | "participant">(initialRole)


  async function rejoin(e: React.FormEvent) {
    e.preventDefault()
    if (!meetingId || name.trim().length < 2) return
    setLoading(true)
    setError(null)
    try {
      const session = await joinMeetingSession({
        meetingId,
        name: name.trim(),
        role: role === "host" ? "host" : "participant",
      })
      const stored: StoredSession = {
        meetingId,
        authToken: session.authToken,
        role: session.role,
        name: name.trim(),
        createdAt: Date.now(),
      }
      saveSession(stored)
      navigate(`/sala/${meetingId}`, {
        replace: true,
        state: {
          authToken: session.authToken,
          role: session.role,
          name: name.trim(),
        },
      })
    } catch (err) {
      // Consulta ainda não aberta ou verificação fora do ar: a página da sala mostra a
      // espera e entra sozinha quando liberar.
      if (
        err instanceof ApiRequestError &&
        (err.code === "aguardando_medico" || err.code === "verificacao_indisponivel")
      ) {
        navigate(`/sala/${meetingId}`, {
          replace: true,
          state: { role: "participant", name: name.trim() },
        })
        return
      }
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível entrar de novo. A sala pode ter sido encerrada.",
      )
    } finally {
      setLoading(false)
    }
  }

  if (!meetingId) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <p className="text-muted-foreground">Sala inválida.</p>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-8 px-4 py-12 sm:px-6">
      <div className="animate-fade-up text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-full border border-border bg-card shadow-card">
          <PhoneOff className="size-6 text-muted-foreground" aria-hidden />
        </span>
        <p className="fg-eyebrow mt-6">
          Teleconsulta
        </p>
        <h1 className="font-display mt-3">
          A chamada encerrou
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
          Se precisar, entre de novo pelo mesmo link.
        </p>
      </div>

      <Card className="animate-fade-up animation-delay-150">
        <CardHeader>
          <CardTitle className="text-lg">Entrar novamente</CardTitle>
          <CardDescription>
            Use o mesmo nome.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="flex flex-col gap-4" onSubmit={rejoin}>
            <label className="flex flex-col gap-2">
              <span className="fg-field-label">
                Seu nome
              </span>
              <Input
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Como prefere ser chamado"
                autoFocus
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
            <Button type="submit" size="lg" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Entrando…
                </>
              ) : (
                <>
                  <RotateCcw className="size-4" />
                  Entrar de novo
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      <p className="animate-fade-up animation-delay-300 text-center text-sm text-muted-foreground">
        Preferir o formulário completo da sala?{" "}
        <Link
          to={`/sala/${meetingId}`}
          className="font-emphasis text-foreground underline-offset-4 hover:underline"
        >
          Abrir página de entrada
        </Link>
      </p>

      <p className="text-center text-xs text-muted-foreground">
        {role === "host" ? (
          <Link to="/" className="underline-offset-4 hover:underline">
            Área do médico — criar nova sala
          </Link>
        ) : (
          <span>Se precisar de outra consulta, use o link enviado pelo médico.</span>
        )}
      </p>
    </div>
  )
}
