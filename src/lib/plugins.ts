/**
 * In-meeting plugins (RealtimeKit 2.x: client-registered DOM components).
 * State is shared through RealtimeKit collaborative stores, so doctor and
 * patient see the same thing. Docs:
 * https://developers.cloudflare.com/realtime/realtimekit/core/plugins/
 */

type SyncStore = {
  get(key: string): unknown
  set(key: string, value: unknown): Promise<void>
  subscribe(key: string, cb: (value: unknown) => unknown): void
}
type StoreHost = { stores: { create(name: string): Promise<SyncStore> } }
type Binder = (meeting: StoreHost) => Promise<void>

export type PluginConfig = {
  id: string
  name: string
  icon: string
  permissions: { canActivate: boolean; canDeactivate: boolean }
  component: HTMLElement
}

const svg = (path: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`,
  )}`

const ICONS = {
  notes: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'),
  doc: svg('<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>'),
  timer: svg('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/>'),
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  style: Partial<CSSStyleDeclaration> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  Object.assign(node.style, style)
  if (text) node.textContent = text
  return node
}

function panel(title: string): { root: HTMLElement; body: HTMLElement } {
  const root = el("div", {
    height: "100%",
    width: "100%",
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    padding: "16px",
    boxSizing: "border-box",
    background: "#fafafa",
    color: "#111",
    fontFamily: "Manrope, system-ui, sans-serif",
    overflow: "auto",
  })
  root.append(
    el("p", {
      margin: "0",
      fontFamily: "'Roboto Mono', ui-monospace, monospace",
      fontSize: "11px",
      letterSpacing: "0.08em",
      textTransform: "uppercase",
      color: "#666",
    }, title),
  )
  const body = el("div", { flex: "1", display: "flex", flexDirection: "column", gap: "10px", minHeight: "0" })
  root.append(body)
  return { root, body }
}

function button(label: string): HTMLButtonElement {
  const b = el("button", {
    border: "1px solid #ddd",
    borderRadius: "999px",
    padding: "8px 16px",
    background: "#fff",
    cursor: "pointer",
    fontSize: "14px",
  }, label)
  b.type = "button"
  return b
}

function config(id: string, name: string, icon: string, component: HTMLElement): PluginConfig {
  return { id, name, icon, permissions: { canActivate: true, canDeactivate: true }, component }
}

/** Shared notes: last write wins, the field being typed in is never overwritten. */
function notes(binders: Binder[]): PluginConfig {
  const { root, body } = panel("Notas da sessão")
  const ta = el("textarea", {
    flex: "1",
    minHeight: "200px",
    resize: "none",
    padding: "12px",
    border: "1px solid #ddd",
    borderRadius: "12px",
    font: "15px/1.5 Manrope, system-ui, sans-serif",
  })
  ta.placeholder = "Combinados, orientações, próximos passos… (visível para os dois)"
  body.append(ta)
  binders.push(async (m) => {
    const s = await m.stores.create("dr-notas")
    const pull = () => {
      const v = String(s.get("texto") ?? "")
      if (document.activeElement !== ta && ta.value !== v) ta.value = v
    }
    pull()
    s.subscribe("texto", pull)
    let t: ReturnType<typeof setTimeout> | undefined
    ta.addEventListener("input", () => {
      clearTimeout(t)
      t = setTimeout(() => void s.set("texto", ta.value.slice(0, 20_000)), 400)
    })
    ta.addEventListener("blur", pull)
  })
  return config("notas", "Notas da sessão", ICONS.notes, root)
}

/** Shared document/link (PDF, site). Sites that block embedding get a "new tab" link. */
function documento(binders: Binder[]): PluginConfig {
  const { root, body } = panel("Documento / link")
  const row = el("form", { display: "flex", gap: "8px" })
  const input = el("input", {
    flex: "1",
    padding: "8px 12px",
    border: "1px solid #ddd",
    borderRadius: "999px",
    fontSize: "14px",
  })
  input.type = "url"
  input.placeholder = "https://… (PDF ou página)"
  const open = button("Abrir")
  open.type = "submit"
  row.append(input, open)
  const link = el("a", { fontSize: "13px", color: "#0a6", display: "none" }, "Abrir em nova aba")
  link.target = "_blank"
  link.rel = "noopener noreferrer"
  const frame = el("iframe", { flex: "1", minHeight: "300px", border: "1px solid #ddd", borderRadius: "12px", background: "#fff" })
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-forms")
  body.append(row, link, frame)

  const show = (url: string) => {
    if (!url) return
    frame.src = url
    link.href = url
    link.style.display = "inline"
    if (document.activeElement !== input) input.value = url
  }
  binders.push(async (m) => {
    const s = await m.stores.create("dr-documento")
    const pull = () => show(String(s.get("url") ?? ""))
    pull()
    s.subscribe("url", pull)
    row.addEventListener("submit", (e) => {
      e.preventDefault()
      let url: URL
      try {
        url = new URL(input.value.trim())
      } catch {
        return
      }
      if (url.protocol !== "https:") return
      void s.set("url", url.toString())
      show(url.toString())
    })
  })
  return config("documento", "Documento", ICONS.doc, root)
}

const mmss = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(total / 60)
  return `${String(m).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
}

/** Session timer shared by both sides (start timestamp in the store). */
function cronometro(binders: Binder[]): PluginConfig {
  const { root, body } = panel("Cronômetro")
  const clock = el("p", {
    margin: "auto 0 0",
    textAlign: "center",
    fontFamily: "'Roboto Mono', ui-monospace, monospace",
    fontSize: "64px",
  }, "00:00")
  const actions = el("div", { display: "flex", gap: "8px", justifyContent: "center", marginBottom: "auto" })
  const start = button("Iniciar")
  const reset = button("Zerar")
  actions.append(start, reset)
  body.append(clock, actions)
  let inicio: number | null = null
  setInterval(() => {
    clock.textContent = inicio ? mmss(Date.now() - inicio) : "00:00"
  }, 500)
  binders.push(async (m) => {
    const s = await m.stores.create("dr-cronometro")
    const pull = () => {
      const v = Number(s.get("inicio"))
      inicio = Number.isFinite(v) && v > 0 ? v : null
    }
    pull()
    s.subscribe("inicio", pull)
    start.addEventListener("click", () => {
      inicio = Date.now()
      void s.set("inicio", inicio)
    })
    reset.addEventListener("click", () => {
      inicio = null
      void s.set("inicio", 0)
    })
  })
  return config("cronometro", "Cronômetro", ICONS.timer, root)
}

/** Plugin configs for RealtimeKitClient.init + bind() to call once the room is joined. */
export function createPlugins(): { configs: PluginConfig[]; bind: (meeting: unknown) => Promise<void> } {
  const binders: Binder[] = []
  const configs = [notes(binders), documento(binders), cronometro(binders)]
  return {
    configs,
    bind: async (meeting) => {
      await Promise.all(binders.map((b) => b(meeting as StoreHost).catch((e) => console.error("plugin bind", e))))
    },
  }
}
