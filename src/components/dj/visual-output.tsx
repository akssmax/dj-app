import { useEffect, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { toLinear } from "@/lib/dj/visuals/palettes"
import { visualSession } from "@/lib/dj/visuals/session"
import type { ThemeColors } from "@/lib/dj/visuals/palettes"
import type { VisualSession, VisualSnapshot } from "@/lib/dj/visuals/session"
import { useDJ } from "./provider"
import { Icon } from "./icons"

/**
 * The active theme's deck and waveform colors in linear light. Theme tokens
 * may be color-mix() expressions, so let the browser resolve each one and
 * read the painted pixel back.
 */
export function readThemeColors(): ThemeColors | null {
  const probe = document.createElement("span"),
    paint = document.createElement("canvas").getContext("2d", {
      willReadFrequently: true,
    })
  if (!paint) return null
  document.body.appendChild(probe)
  const read = (token: string) => {
    probe.style.color = `var(${token})`
    paint.clearRect(0, 0, 1, 1)
    paint.fillStyle = getComputedStyle(probe).color
    paint.fillRect(0, 0, 1, 1)
    return toLinear([...paint.getImageData(0, 0, 1, 1).data.slice(0, 3)])
  }
  const colors = {
    deckA: read("--primary"),
    deckB: read("--orange"),
    low: read("--wave-low"),
    mid: read("--wave-mid"),
  }
  probe.remove()
  return colors
}

const OUTPUT_NAME = "cue-visuals-output"

/**
 * Open the visuals in their own window for a TV or projector. The studio
 * draws into it directly, so it needs no route, sync channel or audio of
 * its own. Returns an error message, or null when the window opened.
 */
export function openSecondScreen(session: VisualSession): string | null {
  if (session.outputOpen) {
    window.open("", OUTPUT_NAME)?.focus()
    return null
  }
  const win = window.open("", OUTPUT_NAME, "popup,width=1280,height=720")
  if (!win)
    return "Your browser blocked the window. Allow pop-ups for Cue, then try again."
  const doc = win.document
  doc.title = "Cue visuals"
  doc.body.replaceChildren()
  const style = doc.createElement("style")
  style.textContent = `
    html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
    body.idle { cursor: none; }
    canvas { position: fixed; inset: 0; width: 100%; height: 100%; display: block; }
    .hint {
      position: fixed; left: 50%; bottom: 32px; transform: translateX(-50%);
      padding: 10px 18px; border-radius: 999px; background: rgb(8 6 16 / 70%);
      border: 1px solid rgb(255 255 255 / 15%); color: #fff;
      font: 15px/1.4 system-ui, sans-serif; transition: opacity .4s; white-space: nowrap;
    }
    body.idle .hint, body.full .hint { opacity: 0; }
  `
  const canvas = doc.createElement("canvas"),
    hint = doc.createElement("div")
  hint.className = "hint"
  hint.textContent = "Click for fullscreen · F toggles · Esc exits"
  doc.head.append(style)
  doc.body.append(canvas, hint)

  let detach: () => void
  try {
    detach = session.attach(canvas, win)
  } catch {
    win.close()
    return "This browser can't show WebGL visuals in a second window."
  }
  session.setOutputWindow(win)

  const toggle = () => {
    if (doc.fullscreenElement) void doc.exitFullscreen()
    else void doc.documentElement.requestFullscreen().catch(() => {})
  }
  doc.addEventListener("click", toggle)
  doc.addEventListener("keydown", (event) => {
    if (event.key === "f" || event.key === "F") toggle()
  })
  doc.addEventListener("fullscreenchange", () =>
    doc.body.classList.toggle("full", !!doc.fullscreenElement)
  )
  // Hide the cursor and hint once the mouse rests.
  let idle: ReturnType<typeof setTimeout>
  const wake = () => {
    doc.body.classList.remove("idle")
    clearTimeout(idle)
    idle = setTimeout(() => doc.body.classList.add("idle"), 2500)
  }
  doc.addEventListener("pointermove", wake)
  wake()

  const closed = () => {
    detach()
    session.setOutputWindow(null)
  }
  win.addEventListener("pagehide", closed, { once: true })
  // Closing or reloading the studio takes the output window with it.
  window.addEventListener("pagehide", () => win.close(), { once: true })
  void placeOnOtherScreen(win)
  return null
}

type ScreenDetails = {
  screens: {
    availLeft: number
    availTop: number
    availWidth: number
    availHeight: number
  }[]
  currentScreen: unknown
}

/** Move the window onto another display when Chrome's Window Management API allows it. */
async function placeOnOtherScreen(win: Window) {
  const api = window as Window & {
    getScreenDetails?: () => Promise<ScreenDetails>
  }
  if (!api.getScreenDetails) return
  try {
    const details = await api.getScreenDetails()
    const other = details.screens.find(
      (screen) => screen !== details.currentScreen
    )
    if (!other || win.closed) return
    win.moveTo(other.availLeft, other.availTop)
    win.resizeTo(other.availWidth, other.availHeight)
  } catch {
    // Permission declined: the window stays where it opened.
  }
}

const noSubscribe = () => () => {}
const noSnapshot = () => null

/** The shared visual session's state, or null before the engine exists. */
export function useVisualSession(): [
  VisualSession | null,
  VisualSnapshot | null,
] {
  const { engine } = useDJ()
  const session = engine ? visualSession(engine) : null
  const snapshot = useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    session?.getSnapshot ?? noSnapshot,
    noSnapshot
  )
  return [session, snapshot]
}

/**
 * Always mounted in the studio: feeds Automix and theme colors to the
 * visuals, and shows a stop control while the second screen is open, on any
 * tab.
 */
export function VisualOutputBridge() {
  const { theme, automix } = useDJ()
  const [session, snapshot] = useVisualSession()
  useEffect(() => {
    session?.sync({ automix: automix.active })
  }, [session, automix.active])
  // The shell sets data-theme in an effect; read the tokens after it lands.
  useEffect(() => {
    if (!session) return
    const frame = requestAnimationFrame(() =>
      session.sync({ themeColors: readThemeColors() })
    )
    return () => cancelAnimationFrame(frame)
  }, [session, theme])
  // Catch a window closed without a pagehide (crash or OS close).
  useEffect(() => {
    if (!session || !snapshot?.output) return
    const timer = setInterval(() => {
      if (!session.outputOpen) session.setOutputWindow(null)
    }, 1000)
    return () => clearInterval(timer)
  }, [session, snapshot?.output])
  if (!session || !snapshot?.output) return null
  return (
    <div className="visual-output-pill" role="status">
      <Icon name="activity" size={14} />
      Second screen on
      <Button size="xs" variant="ghost" onClick={() => session.closeOutput()}>
        Stop
      </Button>
    </div>
  )
}
