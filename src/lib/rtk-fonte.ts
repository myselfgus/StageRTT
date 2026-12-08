/**
 * Fonte dentro da sala do RealtimeKit. O UI Kit desenha cada componente em shadow DOM e define a fonte pela variável
 * --rtk-font-family (src/styles/tema.css), mas botões, campos e listas de seleção não herdam fonte por padrão do
 * navegador e ficavam na fonte do sistema. Aqui, cada shadow root dos componentes rtk-* recebe uma folha que faz esses
 * elementos herdarem a fonte. Precisa ser importado antes de o UI Kit criar os componentes.
 */
const FOLHA = typeof CSSStyleSheet !== "undefined" ? new CSSStyleSheet() : null
FOLHA?.replaceSync("button, input, select, textarea, optgroup { font-family: inherit; }")

if (FOLHA && typeof Element !== "undefined" && !(Element.prototype as { __rtkFonte?: boolean }).__rtkFonte) {
  const original = Element.prototype.attachShadow
  Element.prototype.attachShadow = function (init: ShadowRootInit) {
    const raiz = original.call(this, init)
    if (this.tagName.startsWith("RTK-")) {
      try {
        raiz.adoptedStyleSheets = [...raiz.adoptedStyleSheets, FOLHA]
      } catch {
        /* navegador sem adoptedStyleSheets: fica a fonte do sistema nesses elementos */
      }
    }
    return raiz
  }
  ;(Element.prototype as { __rtkFonte?: boolean }).__rtkFonte = true
}
