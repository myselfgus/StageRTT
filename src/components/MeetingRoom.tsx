import "@/lib/rtk-fonte"
import { useEffect, useRef, useState } from "react"
import {
  RealtimeKitProvider,
  useRealtimeKitClient,
  useRealtimeKitMeeting,
} from "@cloudflare/realtimekit-react"
import { RtkMeeting, useLanguage } from "@cloudflare/realtimekit-react-ui"
import { RTK_PT } from "@/lib/rtk-pt"
import { useIconesRtk } from "@/lib/rtk-icones"
import { Loader2, WifiOff } from "@/lib/icones"
import {
  clearSession,
} from "@/lib/api"
import { createPlugins } from "@/lib/plugins"
import { Button } from "@/components/ui/button"

type Props = {
  authToken: string
  meetingId: string
  role?: "host" | "participant"
  onLeave: () => void
}

type Plugins = ReturnType<typeof createPlugins>

/** roomLeft states that really end the visit; anything else is a network drop. */
const FINAL_LEAVE = new Set(["left", "ended", "kicked", "rejected"])

/**
 * Official React UI Kit pattern:
 * https://developers.cloudflare.com/realtime/realtimekit/ui-kit/
 *
 * Host starts recording via worker after roomJoined so storage_config
 * points at our R2 bucket (dashboard external upload is broken).
 */
export function MeetingRoom({ authToken, meetingId, role, onLeave }: Props) {
  const [meeting, initMeeting] = useRealtimeKitClient()
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const plugins = useRef<Plugins | null>(null)

  useEffect(() => {
    let cancelled = false
    plugins.current = createPlugins()

    ;(async () => {
      try {
        await initMeeting({
          authToken,
          defaults: {
            audio: true,
            video: true,
            plugins: plugins.current!.configs,
          },
        })
        if (!cancelled) setReady(true)
      } catch (err) {
        console.error(err)
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Não foi possível iniciar a sessão de vídeo.",
          )
        }
      }
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken])

  if (error) {
    return (
      <div className="mx-auto flex max-w-lg flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="fg-title text-[length:var(--text-title)]">Não deu para entrar</p>
        <p className="text-muted-foreground text-sm leading-relaxed">{error}</p>
        <div className="flex gap-2">
          <Button onClick={() => window.location.reload()}>Tentar de novo</Button>
          <Button
            variant="outline"
            onClick={() => {
              clearSession()
              onLeave()
            }}
          >
            Sair da sala
          </Button>
        </div>
      </div>
    )
  }

  if (!ready || !meeting) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="size-8 animate-spin" aria-hidden />
        <p className="fg-eyebrow">Abrindo a sala…</p>
      </div>
    )
  }

  return (
    <RealtimeKitProvider value={meeting}>
      <MeetingStage
        meetingId={meetingId}
        role={role}
        onLeave={onLeave}
        plugins={plugins.current}
      />
    </RealtimeKitProvider>
  )
}

function MeetingStage({
  meetingId,
  role,
  onLeave,
  plugins,
}: {
  meetingId: string
  role?: "host" | "participant"
  onLeave: () => void
  plugins: Plugins | null
}) {
  const { meeting } = useRealtimeKitMeeting()
  const t = useLanguage(RTK_PT)
  const pluginsBound = useRef(false)
  // ok · reconnecting (SDK retrying) · lost (dropped out of the room)
  const [conn, setConn] = useState<"ok" | "reconnecting" | "lost">("ok")
  const iconPack = useIconesRtk()

  useEffect(() => {
    if (!meeting?.self) return

    const handleLeave = ({ state }: { state: string }) => {
      if (!FINAL_LEAVE.has(state)) {
        // Network drop: keep the session (token stays in this tab) and rejoin.
        if (state === "disconnected" || state === "failed") setConn("lost")
        return
      }
      clearSession()
      onLeave()
    }

    const onJoined = () => {
      setConn("ok")
      if (plugins && !pluginsBound.current) {
        pluginsBound.current = true
        void plugins.bind(meeting)
      }
    }

    const onSocket = ({ state }: { state: string }) => {
      if (state === "connected") setConn((c) => (c === "lost" ? c : "ok"))
      else if (state === "reconnecting" || state === "disconnected") {
        setConn((c) => (c === "lost" ? c : "reconnecting"))
      }
    }
    const onMedia = ({ state }: { state: string }) => {
      if (state === "connected") setConn((c) => (c === "lost" ? c : "ok"))
      else if (state === "reconnecting" || state === "disconnected") {
        setConn((c) => (c === "lost" ? c : "reconnecting"))
      }
    }

    meeting.self.on("roomLeft", handleLeave)
    meeting.self.on("roomJoined", onJoined)
    meeting.meta.on("socketConnectionUpdate", onSocket)
    meeting.meta.on("mediaConnectionUpdate", onMedia)
    // If already in room (re-render), try once
    if (meeting.self.roomJoined) onJoined()

    return () => {
      meeting.self.off("roomLeft", handleLeave)
      meeting.self.off("roomJoined", onJoined)
      meeting.meta.off("socketConnectionUpdate", onSocket)
      meeting.meta.off("mediaConnectionUpdate", onMedia)
    }
  }, [meeting, onLeave, meetingId, role, plugins])

  // Dropped out: rejoin as soon as the network is back (same token, same tab).
  useEffect(() => {
    if (conn !== "lost") return
    const rejoin = () => window.location.reload()
    const t = navigator.onLine ? setTimeout(rejoin, 3000) : undefined
    window.addEventListener("online", rejoin)
    return () => {
      clearTimeout(t)
      window.removeEventListener("online", rejoin)
    }
  }, [conn])

  return (
    <div className="meeting-stage relative w-full overflow-hidden bg-white">
      <RtkMeeting mode="fill" meeting={meeting} showSetupScreen={false} iconPack={iconPack} t={t} />
      {conn === "reconnecting" && (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-50 flex justify-center">
          <span className="flex items-center gap-2 rounded-full bg-black/80 px-4 py-2 text-sm text-white">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Reconectando…
          </span>
        </div>
      )}
      {conn === "lost" && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/85 px-6 text-center text-white">
          <WifiOff className="size-8" aria-hidden />
          <p className="fg-title text-[length:var(--text-title)]">A conexão caiu</p>
          <p className="max-w-sm text-sm text-white/80">
            Você volta para a sala assim que a internet voltar.
          </p>
          <Button onClick={() => window.location.reload()}>Entrar de novo</Button>
        </div>
      )}
      <span className="sr-only">Sala {meetingId}</span>
    </div>
  )
}
