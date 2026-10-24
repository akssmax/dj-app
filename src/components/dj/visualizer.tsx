import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { outgoingDeck } from "@/lib/dj/engine"
import { colorModes } from "@/lib/dj/visuals/palettes"
import { scenes } from "@/lib/dj/visuals/scenes"
import { useDJ, useEngine } from "./provider"
import { Icon } from "./icons"
import { openSecondScreen, useVisualSession } from "./visual-output"

export function Visualizer() {
  const { automix } = useDJ()
  const [session, snapshot] = useVisualSession()
  const stage = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    fps = useRef<HTMLSpanElement>(null)
  const [error, setError] = useState<string | null>(null),
    [idle, setIdle] = useState(false),
    [full, setFull] = useState(false)

  // The shared session draws here while the tab is open; the second screen
  // keeps running on its own when the tab closes.
  useEffect(() => {
    const element = canvas.current
    if (!element || !session) return
    try {
      return session.attach(element, window, (rate, scale) => {
        if (fps.current)
          fps.current.textContent = `${rate} fps · ${Math.round(scale * 100)}%`
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [session])

  // Controls fade out while the mouse rests over the visuals.
  useEffect(() => {
    const element = stage.current
    if (!element) return
    let timer: ReturnType<typeof setTimeout>
    const wake = () => {
      setIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), 2500)
    }
    wake()
    element.addEventListener("pointermove", wake)
    return () => {
      clearTimeout(timer)
      element.removeEventListener("pointermove", wake)
    }
  }, [])

  useEffect(() => {
    const changed = () =>
      setFull(!!stage.current && document.fullscreenElement === stage.current)
    document.addEventListener("fullscreenchange", changed)
    return () => document.removeEventListener("fullscreenchange", changed)
  }, [])

  const toggleFull = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await stage.current?.requestFullscreen()
    } catch {
      setError("Fullscreen is unavailable in this browser window.")
    }
  }

  const scene = snapshot?.scene ?? 0,
    auto = snapshot?.auto ?? true,
    colors = snapshot?.colors ?? "spectrum",
    output = snapshot?.output ?? false
  return (
    <section
      ref={stage}
      className={`visualizer ${idle ? "is-idle" : ""}`}
      aria-label="Music visualizer"
    >
      <canvas ref={canvas} className="visualizer-canvas" aria-hidden="true" />
      <div className="visualizer-controls">
        <div className="visualizer-scenes" role="group" aria-label="Scene">
          {scenes.map((item, index) => (
            <Button
              key={item.id}
              size="xs"
              variant={scene === index ? "secondary" : "ghost"}
              aria-pressed={scene === index}
              onClick={() => session?.select(index)}
            >
              {item.name}
            </Button>
          ))}
        </div>
        <div className="visualizer-actions">
          <span ref={fps} className="visualizer-fps" />
          <div
            className="visualizer-colors"
            role="radiogroup"
            aria-label="Colors"
          >
            {colorModes.map((mode) => (
              <Button
                key={mode.id}
                size="xs"
                variant={colors === mode.id ? "secondary" : "ghost"}
                role="radio"
                aria-checked={colors === mode.id}
                aria-pressed={colors === mode.id}
                title={mode.hint}
                onClick={() => session?.setColors(mode.id)}
              >
                {mode.label}
              </Button>
            ))}
          </div>
          <Button
            size="xs"
            variant={auto ? "secondary" : "ghost"}
            aria-pressed={auto}
            title={
              automix.active
                ? "Automix: a new scene every 8 bars, on each handover and on every drop, timed to the beat"
                : "Change scene on drops, every 32 bars and with each Automix transition"
            }
            onClick={() => session?.setAuto(!auto)}
          >
            <Icon name="shuffle" size={13} />
            Auto
          </Button>
          <Button
            size="xs"
            variant={output ? "secondary" : "ghost"}
            aria-pressed={output}
            title={
              output
                ? "Stop the second screen"
                : "Open the visuals in their own window for a TV or projector"
            }
            onClick={() => {
              if (!session) return
              if (output) session.closeOutput()
              else setError(openSecondScreen(session))
            }}
          >
            <Icon name="maximize" size={13} />
            {output ? "Stop second screen" : "Second screen"}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={full ? "Exit fullscreen" : "Fullscreen visuals"}
            title={full ? "Exit fullscreen" : "Fullscreen visuals"}
            onClick={() => void toggleFull()}
          >
            <Icon name={full ? "minimize" : "maximize"} size={14} />
          </Button>
        </div>
      </div>
      {error && (
        <p className="visualizer-message" role="alert">
          {error}
        </p>
      )}
      <AutomixCard />
    </section>
  )
}

/** Small now/next card over the visuals while Automix runs. */
function AutomixCard() {
  const { automix, tracks } = useDJ()
  const now = useEngine((state) => {
    const id = outgoingDeck(state)
    return {
      title: state[id].track?.title ?? null,
      artist: state[id].track?.artist ?? null,
      camelot: state[id].track?.camelot ?? null,
      bpm: state[id].track?.bpm ?? null,
      transition: state.transition,
    }
  })
  if (!automix.active) {
    return now.title ? null : (
      <p className="visualizer-hint">Play a track or start Automix</p>
    )
  }
  const next = tracks.find((track) => track.id === automix.nextId)
  const mixing = automix.phase === "mixing"
  return (
    <aside className="visualizer-automix" aria-label="Automix">
      <div className="visualizer-automix-label">
        Automix · {mixing ? "mixing" : (automix.set?.phase ?? automix.phase)}
        {now.bpm ? ` · ${Math.round(now.bpm)} BPM` : ""}
      </div>
      {now.title && (
        <div className="visualizer-automix-row">
          <span>Now</span>
          <strong title={now.title}>
            {now.title}
            {now.artist ? ` — ${now.artist}` : ""}
          </strong>
        </div>
      )}
      {next && (
        <div className="visualizer-automix-row">
          <span>Next</span>
          <strong title={next.title}>
            {next.title}
            {now.camelot && next.camelot
              ? ` (${now.camelot} → ${next.camelot})`
              : ""}
          </strong>
        </div>
      )}
      <div
        className="visualizer-automix-bar"
        role="progressbar"
        aria-label={mixing ? "Transition progress" : "Set progress"}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(
          (mixing ? now.transition : (automix.set?.fraction ?? 0)) * 100
        )}
      >
        <i
          style={{
            width: `${(mixing ? now.transition : (automix.set?.fraction ?? 0)) * 100}%`,
          }}
        />
      </div>
    </aside>
  )
}
