import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import App from "./App"
import "./styles/globals.css"
// Design system SettlerUI (cópia sem alteração do bundle.css do artifact SettlerUI): depois do globals.css, para
// os tokens e as fontes do SettlerUI valerem.
import "./styles/settlerui.css"
import "./styles/tema.css"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
