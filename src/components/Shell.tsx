import { useEffect, useState } from "react"
import { Link, Outlet, useLocation } from "react-router-dom"
import { LogOut, Settings, Video } from "@/lib/icones"
import { fetchMe } from "@/lib/api"

export function Shell() {
  const { pathname } = useLocation()
  const inPatientSurface = pathname.startsWith("/sala/")
  const [doctorEmail, setDoctorEmail] = useState<string | null>(null)

  useEffect(() => {
    // Only resolve doctor chrome outside patient room URLs
    if (inPatientSurface) {
      setDoctorEmail(null)
      return
    }
    fetchMe()
      .then((m) => setDoctorEmail(m.authenticated ? m.email ?? null : null))
      .catch(() => setDoctorEmail(null))
  }, [inPatientSurface, pathname])

  return (
    <div className="app-shell flex min-h-dvh flex-col">
      <header
        className={`sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-md ${
          inPatientSurface ? "h-16" : ""
        }`}
      >
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          {/* Patient: brand only (no link to doctor home). Doctor: link home. */}
          {inPatientSurface ? (
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-full border border-border bg-card shadow-xs">
                <Video className="size-4" aria-hidden />
              </span>
              <span className="flex flex-col leading-none">
                <span className="font-[family-name:var(--font-display)] text-[length:var(--text-title)]">
                  <span className="marca-dr">Dr.</span> Gustavo Mendes e Silva
                </span>
                <span className="fg-eyebrow">
                  Teleconsulta · CRM 218133/SP
                </span>
              </span>
            </div>
          ) : (
            <Link to="/" className="group flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-full border border-border bg-card shadow-xs transition group-hover:shadow-sm">
                <Video className="size-4" aria-hidden />
              </span>
              <span className="flex flex-col leading-none">
                <span className="font-[family-name:var(--font-display)] text-[length:var(--text-title)]">
                  <span className="marca-dr">Dr.</span> Gustavo Mendes e Silva
                </span>
                <span className="fg-eyebrow">
                  Área do médico · teleconsulta
                </span>
              </span>
            </Link>
          )}

          <div className="flex items-center gap-3">
            <button
              type="button"
              className="bt-icones inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
              aria-label="Trocar os ícones (Nucleo UI ou Solar)"
              title="Trocar os ícones (Nucleo UI ou Solar)"
            >
              <Settings className="size-4" />
            </button>
            {!inPatientSurface && doctorEmail && (
              <>
                <span className="hidden font-[family-name:var(--font-mono)] text-[10px] text-muted-foreground sm:inline">
                  {doctorEmail}
                </span>
                <a
                  href="/auth/logout"
                  className="inline-flex items-center gap-1.5 font-emphasis text-sm text-muted-foreground transition hover:text-foreground"
                >
                  <LogOut className="size-3.5" />
                  Sair
                </a>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex flex-1 flex-col">
        <Outlet />
      </main>

      {!inPatientSurface && (
        <footer className="border-t border-border/70 py-8">
          <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p className="fg-eyebrow">
              Teleconsulta
            </p>
          </div>
        </footer>
      )}
    </div>
  )
}
