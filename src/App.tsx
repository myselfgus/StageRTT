import { Navigate, Route, Routes } from "react-router-dom"
import { CallEndedPage } from "./pages/CallEndedPage"
import { HomePage } from "./pages/HomePage"
import { SalaPorNome } from "./pages/SalaPorNome"
import { Shell } from "./components/Shell"

export default function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<HomePage />} />
        {/* Doctor host entry — Access-gated (not under public /sala) */}
        <Route path="host/:meetingId" element={<SalaPorNome host />} />
        <Route path="sala/:meetingId" element={<SalaPorNome />} />
        <Route path="sala/:meetingId/encerrada" element={<CallEndedPage />} />
        {/* Unknown paths → doctor home (gated). Patients only use /sala/* */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
