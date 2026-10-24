import { outgoingDeck } from "../engine"
import { SceneDirector } from "./director"
import { VisualDriver } from "./features"
import { colorModes } from "./palettes"
import { VisualRenderer } from "./renderer"
import { scenes } from "./scenes"
import type { DJEngine } from "../engine"
import type { ColorMode, ThemeColors } from "./palettes"

const SCENE_KEY = "cue-visual-scene",
  AUTO_KEY = "cue-visual-auto",
  COLORS_KEY = "cue-visual-colors"
const stored = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Private windows: the choice just isn't remembered.
  }
}

export type VisualSnapshot = {
  scene: number
  auto: boolean
  colors: ColorMode
  /** A second-screen window is open. */
  output: boolean
}

type Output = {
  renderer: VisualRenderer
  win: Window
  onStats?: (fps: number, scale: number) => void
  counted: number
  countedAt: number
}

/**
 * One visualizer per engine, shared by every place that shows it: the
 * Visuals tab preview and the second-screen window. It updates the music
 * features and scene choice once per frame and draws to each attached
 * canvas, and keeps running while any canvas is attached, so the second
 * screen carries on while you work in other tabs.
 */
export class VisualSession {
  readonly driver: VisualDriver
  readonly director: SceneDirector
  private outputs = new Set<Output>()
  private listeners = new Set<() => void>()
  private snapshot: VisualSnapshot
  private automix = false
  private themeColors: ThemeColors | null = null
  private outputWindow: Window | null = null
  private loop: { win: Window; id: number } | null = null
  private last = 0

  constructor(private engine: DJEngine) {
    const saved = stored(COLORS_KEY)
    this.snapshot = {
      scene: Number(stored(SCENE_KEY)) % scenes.length || 0,
      auto: stored(AUTO_KEY) !== "off",
      colors: colorModes.some((mode) => mode.id === saved)
        ? (saved as ColorMode)
        : "spectrum",
      output: false,
    }
    this.driver = new VisualDriver(engine)
    this.director = new SceneDirector(this.snapshot.scene)
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getSnapshot = () => this.snapshot

  select(index: number) {
    this.director.select(index)
    this.set({ scene: index })
  }
  setAuto(auto: boolean) {
    store(AUTO_KEY, auto ? "on" : "off")
    this.set({ auto })
  }
  setColors(colors: ColorMode) {
    store(COLORS_KEY, colors)
    this.set({ colors })
  }
  /** Studio state the visuals follow, pushed in from React. */
  sync(state: { automix?: boolean; themeColors?: ThemeColors | null }) {
    if (state.automix !== undefined) this.automix = state.automix
    if (state.themeColors !== undefined) this.themeColors = state.themeColors
  }

  /**
   * Draw to `canvas` (which may live in another same-origin window) until
   * the returned function is called. Throws when WebGL is unavailable.
   */
  attach(
    canvas: HTMLCanvasElement,
    win: Window = window,
    onStats?: Output["onStats"]
  ) {
    const output: Output = {
      renderer: new VisualRenderer(canvas),
      win,
      onStats,
      counted: 0,
      countedAt: 0,
    }
    this.outputs.add(output)
    this.schedule()
    return () => {
      this.outputs.delete(output)
      output.renderer.dispose()
      this.schedule()
    }
  }

  /** Track the second-screen window so the UI can show it and stop it. */
  setOutputWindow(win: Window | null) {
    this.outputWindow = win
    this.set({ output: !!win })
  }
  closeOutput() {
    this.outputWindow?.close()
    this.setOutputWindow(null)
  }
  get outputOpen() {
    return !!this.outputWindow && !this.outputWindow.closed
  }

  private set(change: Partial<VisualSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change }
    if (change.scene !== undefined) store(SCENE_KEY, String(change.scene))
    for (const listener of this.listeners) listener()
  }

  /**
   * Run the loop on one window's animation frames: the second screen's when
   * it is open (so it renders at that display's refresh rate even while the
   * studio tab is busy), otherwise the studio's.
   */
  private schedule() {
    const live = [...this.outputs].filter((output) => !output.win.closed)
    const win: Window | undefined =
      live.find((output) => output.win !== window)?.win ??
      (live.length ? live[0].win : undefined)
    if (this.loop && this.loop.win === win) return
    if (this.loop && !this.loop.win.closed)
      this.loop.win.cancelAnimationFrame(this.loop.id)
    this.loop = null
    if (!win) return
    this.last = 0
    const step = (now: number) => {
      if (!this.loop || this.loop.win !== win) return
      this.loop.id = win.requestAnimationFrame(step)
      // Each window has its own clock origin; work in wall-clock ms.
      this.tick(win.performance.timeOrigin + now)
    }
    this.loop = { win, id: win.requestAnimationFrame(step) }
  }

  private tick(time: number) {
    const interval = this.last ? time - this.last : 16
    this.last = time
    const dt = Math.min(interval / 1000, 0.1)
    for (const output of this.outputs)
      if (output.win.closed) {
        this.outputs.delete(output)
        this.schedule()
        return
      }
    const engine = this.engine,
      driver = this.driver,
      director = this.director
    driver.colorMode = this.snapshot.colors
    driver.themeColors = this.themeColors
    const events = driver.update(dt),
      state = engine.getSnapshot(),
      lead = outgoingDeck(state),
      incoming = state.autoOut === "A" ? "B" : "A"
    director.update(dt, {
      auto: this.snapshot.auto,
      automix: this.automix,
      ...events,
      // Automix arms the next transition long before it starts (progress 0
      // while it waits for the exit zone); only a running one leads.
      transition:
        state.auto && state.autoOut && state.transition > 0
          ? state.transition
          : null,
      incomingEnergy: state[incoming].track?.energy ?? null,
      energy: state[lead].track?.energy ?? null,
    })
    if (director.target !== this.snapshot.scene)
      this.set({ scene: director.target })
    const seconds = (time % 3.6e6) / 1000
    for (const output of this.outputs) {
      output.renderer.render(driver.frame, director.view, seconds, interval)
      output.counted++
      if (!output.countedAt) output.countedAt = time
      if (output.onStats && time - output.countedAt > 500) {
        output.onStats(
          Math.round((output.counted * 1000) / (time - output.countedAt)),
          output.renderer.renderScale
        )
        output.counted = 0
        output.countedAt = time
      }
    }
  }
}

const sessions = new WeakMap<DJEngine, VisualSession>()
/** The engine's shared visual session, created on first use. */
export function visualSession(engine: DJEngine) {
  let session = sessions.get(engine)
  if (!session) sessions.set(engine, (session = new VisualSession(engine)))
  return session
}
