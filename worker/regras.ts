// Regras puras (sem imports): testáveis direto com node.

/** Resposta de dr-agenda para /internal/access. */
export type AgendaAccess = {
  allowed: boolean
  source?: string
  pay_url?: string | null
  payment_status?: string | null
  amount_label?: string | null
  title?: string | null
  starts_at?: string | null
  require_payment?: boolean
  /** Médico fechou a sala deste horário sem uso (dr-agenda room_closed_at) */
  room_closed?: boolean
  /** O médico ainda não abriu a consulta no dr-ambiance */
  aguardando_medico?: boolean
}

/** A resposta de dr-agenda só vale se for um objeto com `allowed` booleano. */
export function acessoValido(dados: unknown): dados is AgendaAccess {
  return (
    typeof dados === "object" &&
    dados !== null &&
    typeof (dados as { allowed?: unknown }).allowed === "boolean"
  )
}

/** Configuração aplicada a toda sala: nunca grava sozinha, transcreve ao final. */
export function corpoConfigSala(env: { TRANSCRIPTION_LANGUAGE?: string }) {
  return {
    record_on_start: false,
    transcribe_on_end: true,
    session_keep_alive_time_in_secs: 600,
    ai_config: {
      transcription: {
        language: env.TRANSCRIPTION_LANGUAGE?.trim() || "pt-BR",
      },
    },
  }
}

export type RespostaAcesso =
  | { ok: true }
  | {
      ok: false
      status: 409 | 423 | 402 | 503
      body: Record<string, unknown>
    }

/** Decide se o paciente pode entrar, na ordem: verificação, médico, sala, pagamento. */
export function respostaDoAcesso(access: AgendaAccess | null): RespostaAcesso {
  if (!access) {
    return {
      ok: false,
      status: 503,
      body: {
        error: "Não foi possível verificar a sua consulta agora. Tentando de novo…",
        code: "verificacao_indisponivel",
      },
    }
  }
  if (access.aguardando_medico === true || access.source === "aguardando_medico") {
    return {
      ok: false,
      status: 409,
      body: {
        error: "Aguardando o médico abrir a consulta",
        code: "aguardando_medico",
        title: access.title,
      },
    }
  }
  if (access.room_closed) {
    return {
      ok: false,
      status: 423,
      body: {
        error: "O Dr. Gustavo fechou a sala deste horário.",
        code: "room_closed",
        title: access.title,
      },
    }
  }
  if (!access.allowed) {
    return {
      ok: false,
      status: 402,
      body: {
        error: "Pagamento necessário para entrar na sala",
        code: "payment_required",
        payUrl: access.pay_url,
        paymentStatus: access.payment_status,
        amountLabel: access.amount_label,
        title: access.title,
      },
    }
  }
  return { ok: true }
}

// ── Gravação e salas: a ordem das chamadas fica aqui, com as chamadas à API injetadas ──

/** Estados em que a gravação ainda está em andamento. */
export const ESTADOS_GRAVACAO_ATIVA = ["INVOKED", "RECORDING", "PAUSED"] as const

export function gravacaoEstaAtiva(status?: string | null): boolean {
  return Boolean(status) && (ESTADOS_GRAVACAO_ATIVA as readonly string[]).includes(status!)
}

export type GravacaoMin = { id: string; status?: string | null }

/**
 * Inicia a gravação de uma sala sem nunca abrir uma segunda.
 * 1) Se já há gravação ativa, devolve ela.
 * 2) Senão inicia só áudio (com video_config.export_file false).
 * 3) Se a API recusar: confere de novo se há uma ativa (outra chamada pode ter
 *    iniciado ao mesmo tempo) e devolve ela; se a recusa for do corpo (400/422),
 *    tenta de novo sem video_config.
 */
export async function iniciarOuReusarGravacao(deps: {
  ativa(): Promise<GravacaoMin | null>
  iniciar(comVideoConfig: boolean): Promise<GravacaoMin>
  recusaDoCorpo(e: unknown): boolean
  avisar?(msg: string): void
}): Promise<{ recordingId: string; status: string; jaAtiva: boolean }> {
  const reusar = (g: GravacaoMin) => ({
    recordingId: g.id,
    status: g.status || "RECORDING",
    jaAtiva: true,
  })
  const ativaSemErro = () => deps.ativa().catch(() => null)

  const antes = await deps.ativa()
  if (antes) return reusar(antes)

  try {
    const g = await deps.iniciar(true)
    return { recordingId: g.id, status: g.status || "INVOKED", jaAtiva: false }
  } catch (e1) {
    const depois = await ativaSemErro()
    if (depois) return reusar(depois)
    if (!deps.recusaDoCorpo(e1)) throw e1
    deps.avisar?.(
      `iniciarGravacao: a API recusou video_config; tentando sem ele (${e1 instanceof Error ? e1.message : String(e1)})`,
    )
    try {
      const g = await deps.iniciar(false)
      return { recordingId: g.id, status: g.status || "INVOKED", jaAtiva: false }
    } catch (e2) {
      const ultima = await ativaSemErro()
      if (ultima) return reusar(ultima)
      throw e2
    }
  }
}

/**
 * Encerra a sessão: para a gravação informada e também qualquer outra que ainda
 * esteja ativa na sala, depois tira todos da sala. Erros são registrados e não
 * impedem os passos seguintes (sala sem sessão ativa não é erro).
 */
export async function encerrarSessaoDaSala(deps: {
  recordingId?: string | null
  ativa(): Promise<GravacaoMin | null>
  parar(id: string): Promise<unknown>
  expulsarTodos(): Promise<unknown>
  registrar(msg: string, e: unknown): void
}): Promise<{ gravacaoParada: boolean; recordingId: string | null }> {
  let id = deps.recordingId || null
  let gravacaoParada = false
  if (id) {
    try {
      await deps.parar(id)
      gravacaoParada = true
    } catch (e) {
      deps.registrar("encerrarSessao: parar gravação informada", e)
    }
  }
  let ativa: GravacaoMin | null = null
  try {
    ativa = await deps.ativa()
  } catch (e) {
    deps.registrar("encerrarSessao: consultar gravação ativa", e)
  }
  if (ativa && (ativa.id !== id || !gravacaoParada)) {
    try {
      await deps.parar(ativa.id)
      gravacaoParada = true
    } catch (e) {
      deps.registrar("encerrarSessao: parar gravação ativa", e)
    }
    if (!id) id = ativa.id
  }
  try {
    await deps.expulsarTodos()
  } catch (e) {
    deps.registrar("encerrarSessao: encerrar sessão ativa", e)
  }
  return { gravacaoParada, recordingId: id }
}

/**
 * Lê todas as páginas de GET /meetings (page_no começa em 1) e devolve os ids sem
 * repetição. Para quando a página vem vazia ou menor que o tamanho pedido, quando
 * já leu total_count, ou no limite de páginas (proteção contra laço sem fim).
 */
export async function idsDeTodasAsSalas(
  pagina: (pageNo: number) => Promise<{ data: { id: string }[]; paging?: { total_count?: number } }>,
  porPagina: number,
  limitePaginas = 1000,
): Promise<string[]> {
  const ids = new Set<string>()
  let lidas = 0
  for (let n = 1; n <= limitePaginas; n++) {
    const { data, paging } = await pagina(n)
    if (!data.length) break
    for (const s of data) if (s?.id) ids.add(s.id)
    lidas += data.length
    if (data.length < porPagina) break
    if (typeof paging?.total_count === "number" && lidas >= paging.total_count) break
  }
  return [...ids]
}
