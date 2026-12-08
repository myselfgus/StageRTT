import test from "node:test"
import assert from "node:assert/strict"
import { corpoConfigSala, respostaDoAcesso } from "../worker/regras.ts"

test("sem resposta da agenda → 503 verificacao_indisponivel", () => {
  const r = respostaDoAcesso(null)
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.equal(r.status, 503)
    assert.equal(r.body.code, "verificacao_indisponivel")
  }
})

test("aguardando_medico true → 409", () => {
  const r = respostaDoAcesso({ allowed: true, aguardando_medico: true, title: "T" })
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.equal(r.status, 409)
    assert.equal(r.body.code, "aguardando_medico")
    assert.equal(r.body.title, "T")
  }
})

test("source aguardando_medico → 409", () => {
  const r = respostaDoAcesso({ allowed: false, source: "aguardando_medico" })
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.status, 409)
})

test("room_closed → 423", () => {
  const r = respostaDoAcesso({ allowed: true, room_closed: true, title: "T" })
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.equal(r.status, 423)
    assert.equal(r.body.code, "room_closed")
    assert.equal(r.body.error, "O Dr. Gustavo fechou a sala deste horário.")
  }
})

test("sem pagamento → 402 payment_required", () => {
  const r = respostaDoAcesso({
    allowed: false,
    pay_url: "https://pay",
    payment_status: "pending",
    amount_label: "R$ 100",
    title: "T",
  })
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.equal(r.status, 402)
    assert.deepEqual(r.body, {
      error: "Pagamento necessário para entrar na sala",
      code: "payment_required",
      payUrl: "https://pay",
      paymentStatus: "pending",
      amountLabel: "R$ 100",
      title: "T",
    })
  }
})

test("liberado → ok", () => {
  assert.deepEqual(respostaDoAcesso({ allowed: true }), { ok: true })
})

test("corpoConfigSala usa pt-BR por padrão", () => {
  const c = corpoConfigSala({})
  assert.equal(c.ai_config.transcription.language, "pt-BR")
  assert.equal(c.record_on_start, false)
  assert.equal(c.transcribe_on_end, true)
  assert.equal(c.session_keep_alive_time_in_secs, 600)
})

test("corpoConfigSala respeita TRANSCRIPTION_LANGUAGE", () => {
  assert.equal(corpoConfigSala({ TRANSCRIPTION_LANGUAGE: "pt" }).ai_config.transcription.language, "pt")
})

test("resposta da agenda sem allowed booleano não vale (vira 503)", async () => {
  const { acessoValido } = await import("../worker/regras.ts")
  assert.equal(acessoValido(null), false)
  assert.equal(acessoValido("ok"), false)
  assert.equal(acessoValido({}), false)
  assert.equal(acessoValido({ allowed: "true" }), false)
  assert.equal(acessoValido({ allowed: false, source: "aguardando_medico" }), true)
})
