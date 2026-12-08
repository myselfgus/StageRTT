import { useEffect, useState } from "react"
import { useParams } from "react-router-dom"
import { Loader2 } from "@/lib/icones"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { HostMeetingPage } from "./HostMeetingPage"
import { MeetingPage } from "./MeetingPage"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Campo = "cpf" | "nascimento" | "cep" | "nome"
const PERGUNTA: Record<Campo, { label: string; placeholder: string; mode: "numeric" | "text" }> = {
  cpf: { label: "Seu CPF", placeholder: "000.000.000-00", mode: "numeric" },
  nascimento: { label: "Sua data de nascimento", placeholder: "dd/mm/aaaa", mode: "numeric" },
  cep: { label: "O CEP do seu endereço", placeholder: "00000-000", mode: "numeric" },
  nome: { label: "Seu nome completo", placeholder: "Nome completo", mode: "text" },
}

/** /sala/{nome} e /host/{nome}: acha a sala fixa do paciente; links antigos (/sala/{uuid}) seguem iguais. */
export function SalaPorNome({ host = false }: { host?: boolean }) {
  const { meetingId: param = "" } = useParams()
  const porNome = !UUID.test(param)
  const [id, setId] = useState<string | null>(porNome ? null : param)
  const [campo, setCampo] = useState<Campo | null>(null)
  const [valor, setValor] = useState("")
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [nome, setNome] = useState<string | undefined>(undefined)
  const [naoAchou, setNaoAchou] = useState(false)

  useEffect(() => {
    if (!porNome) return
    fetch(`/api/salas/${encodeURIComponent(param)}${host ? "/host" : ""}`, { credentials: "include" })
      .then(async (r) => {
        if (host && r.status === 401) {
          window.location.href = `/auth/login?returnTo=${encodeURIComponent(`/host/${param}`)}`
          return
        }
        const j = (await r.json()) as { meetingId?: string; nome?: string; campo?: Campo; error?: string }
        if (j.meetingId) {
          setNome(j.nome || undefined)
          setId(j.meetingId)
        } else if (j.campo) setCampo(j.campo)
        else if (r.status === 404) setNaoAchou(true)
        else setErro(j.error || "Não deu para abrir a sala. Tente de novo.")
      })
      .catch(() => setErro("Sem conexão. Tente de novo."))
  }, [param, porNome, host])

  async function conferir(e: React.FormEvent) {
    e.preventDefault()
    if (!campo) return
    setEnviando(true)
    setErro(null)
    try {
      const r = await fetch(`/api/salas/${encodeURIComponent(param)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campo, valor }),
      })
      const j = (await r.json()) as { meetingId?: string; nome?: string; error?: string }
      if (j.meetingId) {
        setNome(j.nome || undefined)
        setId(j.meetingId)
      }
      else setErro(j.error || "Não confere. Tente de novo.")
    } catch {
      setErro("Sem conexão. Tente de novo.")
    } finally {
      setEnviando(false)
    }
  }

  if (id) return host ? <HostMeetingPage id={id} /> : <MeetingPage id={id} nome={nome} />

  if (naoAchou) return <SalaNaoEncontrada />

  if (!campo) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        {erro ? <p className="text-muted-foreground">{erro}</p> : <Loader2 className="size-5 animate-spin text-muted-foreground" />}
      </div>
    )
  }

  const q = PERGUNTA[campo]
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
      <Card>
        <CardHeader>
          <CardTitle>Entrar na teleconsulta</CardTitle>
          <CardDescription>Para abrir a sala, confirme um dado do seu cadastro.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="flex flex-col gap-4" onSubmit={conferir}>
            <label className="flex flex-col gap-2">
              <span className="fg-field-label">{q.label}</span>
              <Input
                required
                maxLength={120}
                inputMode={q.mode}
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                placeholder={q.placeholder}
                autoFocus
              />
            </label>
            {erro && (
              <p role="alert" className="text-sm text-destructive">
                {erro}
              </p>
            )}
            <Button type="submit" disabled={enviando}>
              {enviando ? <Loader2 className="size-4 animate-spin" /> : "Entrar"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

/** Link de sala que não existe (incompleto ou de um horário antigo): diz o que pode ter sido e dá duas saídas. */
export function SalaNaoEncontrada() {
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-6 py-12">
      <h1 className="font-display text-[36px] leading-[1.05]">Não achamos esta sala</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        O link pode estar incompleto ou ser de um horário que já passou. O link certo está na sua página, na Agenda.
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
