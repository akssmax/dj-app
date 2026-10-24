import { describe, expect, it } from "vitest"
import {
  AUTOMIX_BARS,
  SceneDirector,
  moodForEnergy,
  suggestScene,
} from "./director"
import { scenes } from "./scenes"

const quiet = {
  auto: true,
  automix: false,
  drop: false,
  phrase: false,
  bar: false,
  handover: false,
  beatSeconds: 0.5,
  transition: null,
  incomingEnergy: null,
  energy: 6,
}

describe("scene suggestions", () => {
  it("matches mood to track energy", () => {
    expect(moodForEnergy(3)).toBe("calm")
    expect(moodForEnergy(6)).toBe("driving")
    expect(moodForEnergy(9)).toBe("intense")
  })
  it("never suggests the current scene", () => {
    for (let seed = 0; seed < 1; seed += 0.05) {
      const next = suggestScene("calm", 1, seed)
      expect(next).not.toBe(1)
      expect(scenes[next].mood).toBe("calm")
    }
  })
})

describe("SceneDirector", () => {
  it("dissolves along with an Automix transition and settles after it", () => {
    const director = new SceneDirector(0, () => 0)
    director.update(0.016, { ...quiet, transition: 0, incomingEnergy: 3 })
    const incoming = director.view.to
    expect(scenes[incoming].mood).toBe("calm")
    expect(director.view.mix).toBe(0)
    director.update(0.016, { ...quiet, transition: 0.5, incomingEnergy: 3 })
    expect(director.view.mix).toBeCloseTo(0.5)
    director.update(0.016, { ...quiet, transition: 0.6, incomingEnergy: 3 })
    // The engine clears its transition when the mix ends.
    for (let i = 0; i < 80; i++) director.update(0.016, quiet)
    expect(director.view).toEqual({ from: incoming, to: incoming, mix: 0 })
  })
  it("fades a picked scene in over about a second", () => {
    const director = new SceneDirector(0)
    director.select(3)
    expect(director.target).toBe(0)
    director.update(0.6, { ...quiet, auto: false })
    expect(director.view.mix).toBeCloseTo(0.5)
    expect(director.target).toBe(3)
    director.update(0.7, { ...quiet, auto: false })
    expect(director.view).toEqual({ from: 3, to: 3, mix: 0 })
  })
  it("lets a manual pick win over a running transition until it ends", () => {
    const director = new SceneDirector(0, () => 0)
    director.update(0.016, { ...quiet, transition: 0.3, incomingEnergy: 9 })
    director.select(9)
    for (let i = 0; i < 100; i++)
      director.update(0.016, { ...quiet, transition: 0.3 + i * 0.005 })
    expect(director.view).toEqual({ from: 9, to: 9, mix: 0 })
    // The next transition follows the mix again.
    director.update(0.016, quiet)
    director.update(0.016, { ...quiet, transition: 0.5 })
    expect(director.view.mix).toBeGreaterThan(0)
  })
  it("keeps the scene through transitions when Auto is off", () => {
    const director = new SceneDirector(2)
    director.update(0.016, { ...quiet, auto: false, transition: 0.5 })
    expect(director.view).toEqual({ from: 2, to: 2, mix: 0 })
  })
})

describe("SceneDirector while Automix runs", () => {
  const automix = { ...quiet, automix: true }
  it("changes scene every 8 bars, fading in over one beat", () => {
    const director = new SceneDirector(0, () => 0)
    for (let i = 0; i < AUTOMIX_BARS - 1; i++)
      director.update(0.016, { ...automix, bar: true })
    expect(director.view).toEqual({ from: 0, to: 0, mix: 0 })
    director.update(0, { ...automix, bar: true })
    const next = director.view.to
    expect(next).not.toBe(0)
    director.update(0.25, automix)
    expect(director.view.mix).toBeCloseTo(0.5)
    director.update(0.26, automix)
    expect(director.view).toEqual({ from: next, to: next, mix: 0 })
  })
  it("cuts on a drop within a couple of frames", () => {
    const director = new SceneDirector(0, () => 0)
    director.update(0, { ...automix, drop: true })
    const next = director.view.to
    expect(scenes[next].mood).toBe("intense")
    director.update(0.033, automix)
    director.update(0.033, automix)
    expect(director.view).toEqual({ from: next, to: next, mix: 0 })
  })
  it("switches on a handover instead of a long dissolve", () => {
    const director = new SceneDirector(0, () => 0)
    director.update(0, {
      ...automix,
      handover: true,
      transition: 0.95,
      energy: 3,
    })
    expect(scenes[director.view.to].mood).toBe("calm")
    director.update(0.5, { ...automix, transition: 0.97 })
    expect(director.view.mix).toBe(0)
    expect(scenes[director.view.from].mood).toBe("calm")
  })
})
