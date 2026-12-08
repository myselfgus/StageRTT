import test from "node:test"
import assert from "node:assert/strict"
import {
  encerrarSessaoDaSala,
  gravacaoEstaAtiva,
  idsDeTodasAsSalas,
  iniciarOuReusarGravacao,
  type GravacaoMin,
} from "../worker/regras.ts"

class Recusa extends Error {
  status: number
  constructor(status: number) {
    super(`HTTP ${status}`)
    this.status = status
  }
}
const recusaDoCorpo = (e: unknown) => e instanceof Recusa && (e.status === 400 || e.status === 422)

test("estados ativos: INVOKED, RECORDING, PAUSED", () => {
  for (const s of ["INVOKED", "RECORDING", "PAUSED"]) assert.equal(gravacaoEstaAtiva(s), true)
  for (const s of ["UPLOADING", "UPLOADED", "ERRORED", "", null, undefined]) assert.equal(gravacaoEstaAtiva(s), false)
})

test("já existe gravação ativa: devolve ela e não inicia outra", async () => {
  let iniciou = 0
  const r = await iniciarOuReusarGravacao({
    ativa: async () => ({ id: "rec-1", status: "RECORDING" }),
    iniciar: async () => {
      iniciou++
      return { id: "rec-2" }
    },
    recusaDoCorpo,
  })
  assert.deepEqual(r, { recordingId: "rec-1", status: "RECORDING", jaAtiva: true })
  assert.equal(iniciou, 0)
})

test("sem gravação ativa: inicia com video_config", async () => {
  const chamadas: boolean[] = []
  const r = await iniciarOuReusarGravacao({
    ativa: async () => null,
    iniciar: async (v) => {
      chamadas.push(v)
      return { id: "rec-n", status: "INVOKED" }
    },
    recusaDoCorpo,
  })
  assert.deepEqual(r, { recordingId: "rec-n", status: "INVOKED", jaAtiva: false })
  assert.deepEqual(chamadas, [true])
})

test("início recusado porque outra chamada já iniciou: devolve a ativa", async () => {
  let consultas = 0
  const chamadas: boolean[] = []
  const r = await iniciarOuReusarGravacao({
    ativa: async () => (consultas++ === 0 ? null : { id: "rec-outra", status: "INVOKED" }),
    iniciar: async (v) => {
      chamadas.push(v)
      throw new Recusa(400)
    },
    recusaDoCorpo,
  })
  assert.deepEqual(r, { recordingId: "rec-outra", status: "INVOKED", jaAtiva: true })
  assert.deepEqual(chamadas, [true])
})

test("video_config recusado (422): tenta de novo sem ele e avisa", async () => {
  const chamadas: boolean[] = []
  const avisos: string[] = []
  const r = await iniciarOuReusarGravacao({
    ativa: async () => null,
    iniciar: async (v) => {
      chamadas.push(v)
      if (v) throw new Recusa(422)
      return { id: "rec-sem-video" }
    },
    recusaDoCorpo,
    avisar: (m) => avisos.push(m),
  })
  assert.deepEqual(r, { recordingId: "rec-sem-video", status: "INVOKED", jaAtiva: false })
  assert.deepEqual(chamadas, [true, false])
  assert.equal(avisos.length, 1)
})

test("erro que não é do corpo (500) e nenhuma ativa: lança sem nova tentativa", async () => {
  const chamadas: boolean[] = []
  await assert.rejects(
    iniciarOuReusarGravacao({
      ativa: async () => null,
      iniciar: async (v) => {
        chamadas.push(v)
        throw new Recusa(500)
      },
      recusaDoCorpo,
    }),
    /HTTP 500/,
  )
  assert.deepEqual(chamadas, [true])
})

test("erro ao consultar a gravação ativa antes de iniciar: lança e não inicia", async () => {
  let iniciou = 0
  await assert.rejects(
    iniciarOuReusarGravacao({
      ativa: async () => {
        throw new Recusa(500)
      },
      iniciar: async () => {
        iniciou++
        return { id: "x" }
      },
      recusaDoCorpo,
    }),
  )
  assert.equal(iniciou, 0)
})

function encerrar(opts: {
  recordingId?: string | null
  ativa: GravacaoMin | null | Error
  falhaParar?: string[]
  falhaExpulsar?: boolean
}) {
  const paradas: string[] = []
  let expulsou = 0
  const p = encerrarSessaoDaSala({
    recordingId: opts.recordingId,
    ativa: async () => {
      if (opts.ativa instanceof Error) throw opts.ativa
      return opts.ativa
    },
    parar: async (id) => {
      paradas.push(id)
      if (opts.falhaParar?.includes(id)) throw new Error("falhou " + id)
    },
    expulsarTodos: async () => {
      expulsou++
      if (opts.falhaExpulsar) throw new Error("sem sessão ativa")
    },
    registrar: () => {},
  })
  return { p, paradas, expulsou: () => expulsou }
}

test("encerrar com id informado: para essa e tira todos", async () => {
  const e = encerrar({ recordingId: "r1", ativa: { id: "r1", status: "RECORDING" } })
  assert.deepEqual(await e.p, { gravacaoParada: true, recordingId: "r1" })
  assert.deepEqual(e.paradas, ["r1"])
  assert.equal(e.expulsou(), 1)
})

test("encerrar sem id: acha a ativa e para", async () => {
  const e = encerrar({ recordingId: null, ativa: { id: "r9" } })
  assert.deepEqual(await e.p, { gravacaoParada: true, recordingId: "r9" })
  assert.deepEqual(e.paradas, ["r9"])
})

test("encerrar: outra gravação ainda ativa também é parada", async () => {
  const e = encerrar({ recordingId: "r1", ativa: { id: "r2" } })
  assert.deepEqual(await e.p, { gravacaoParada: true, recordingId: "r1" })
  assert.deepEqual(e.paradas, ["r1", "r2"])
})

test("encerrar: sala sem sessão e sem gravação não é erro", async () => {
  const e = encerrar({ recordingId: null, ativa: null, falhaExpulsar: true })
  assert.deepEqual(await e.p, { gravacaoParada: false, recordingId: null })
  assert.equal(e.expulsou(), 1)
})

test("encerrar: falha ao consultar a ativa não impede o kick-all", async () => {
  const e = encerrar({ recordingId: "r1", ativa: new Error("500"), falhaParar: ["r1"] })
  assert.deepEqual(await e.p, { gravacaoParada: false, recordingId: "r1" })
  assert.equal(e.expulsou(), 1)
})

test("todas as salas: percorre páginas a partir de 1 até total_count", async () => {
  const salas = Array.from({ length: 5 }, (_, i) => ({ id: `m${i}` }))
  const pedidas: number[] = []
  const ids = await idsDeTodasAsSalas(async (n) => {
    pedidas.push(n)
    return { data: salas.slice((n - 1) * 2, n * 2), paging: { total_count: 5 } }
  }, 2)
  assert.deepEqual(ids, ["m0", "m1", "m2", "m3", "m4"])
  assert.deepEqual(pedidas, [1, 2, 3])
})

test("todas as salas: para na página vazia e não repete ids", async () => {
  const paginas = [[{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }], []]
  const ids = await idsDeTodasAsSalas(async (n) => ({ data: paginas[n - 1] ?? [] }), 2)
  assert.deepEqual(ids, ["a", "b", "c"])
})

test("todas as salas: API que ignora a página não gera laço sem fim", async () => {
  let n = 0
  const ids = await idsDeTodasAsSalas(async () => {
    n++
    return { data: [{ id: "x" }, { id: "y" }] }
  }, 2, 5)
  assert.deepEqual(ids, ["x", "y"])
  assert.equal(n, 5)
})
