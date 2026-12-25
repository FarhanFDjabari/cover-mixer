import { describe, expect, test } from 'vitest'
import { detectPitch } from '../src/audio/pitch'
import { tuneVoice, type TuneSettings } from '../src/audio/tune'
import { cents, join, median, SAMPLE_RATE, silence, sing } from './signals'

const A3 = 220
const A_MINOR = { root: 9, mode: 'minor' } as const
const settings = (change: Partial<TuneSettings> = {}): TuneSettings => ({ key: A_MINOR, referenceCents: 0, amount: 1, parts: null, transpose: 0, ...change })
const detuned = (offset: number) => A3 * 2 ** (offset / 1200)

const pitchBetween = (voice: Float32Array, from: number, to: number) => {
  const { f0 } = detectPitch(voice, SAMPLE_RATE)
  return median([...f0.slice(from * 100, to * 100)].filter((value) => value > 0))
}

describe('detectPitch', () => {
  test.each([82, 147, 220, 440, 830])('finds a steady %d Hz note within 5 cents', (frequency) => {
    const pitch = pitchBetween(sing(1, () => frequency), 0.2, 0.8)
    expect(Math.abs(cents(pitch, frequency))).toBeLessThan(5)
  })

  test('reports silence and noise as unvoiced', () => {
    const noise = Float32Array.from({ length: SAMPLE_RATE }, (_, n) => (((Math.sin(n * 127.1) * 43758.5453) % 1) * 0.2))
    const { f0 } = detectPitch(join(silence(0.5), noise), SAMPLE_RATE)
    expect([...f0].filter((value) => value > 0).length / f0.length).toBeLessThan(0.05)
  })
})

describe('tuneVoice', () => {
  const tune = (voice: Float32Array, change?: Partial<TuneSettings>) => tuneVoice(voice, SAMPLE_RATE, detectPitch(voice, SAMPLE_RATE), settings(change))

  test('leaves the voice untouched when the amount is zero', () => {
    const voice = sing(1, () => detuned(35))
    expect(tune(voice, { amount: 0 })).toEqual(voice)
  })

  test.each([35, -40])('pulls a note that is %d cents off onto the scale at full strength', (offset) => {
    const tuned = tune(sing(1.5, () => detuned(offset)))
    expect(Math.abs(cents(pitchBetween(tuned, 0.3, 1.2), A3))).toBeLessThan(6)
  })

  test('corrects only part of the way at a low amount', () => {
    const tuned = tune(sing(1.5, () => detuned(40)), { amount: 0.25 })
    const left = cents(pitchBetween(tuned, 0.5, 1.2), A3)
    expect(left).toBeGreaterThan(12)
    expect(left).toBeLessThan(28)
  })

  test('changes only the chosen parts', () => {
    const voice = sing(3, () => detuned(40))
    const tuned = tune(voice, { parts: [{ start: 1, end: 2 }] })
    expect(tuned.slice(0, 0.95 * SAMPLE_RATE)).toEqual(voice.slice(0, 0.95 * SAMPLE_RATE))
    expect(tuned.slice(2.05 * SAMPLE_RATE)).toEqual(voice.slice(2.05 * SAMPLE_RATE))
    expect(Math.abs(cents(pitchBetween(tuned, 1.2, 1.8), A3))).toBeLessThan(6)
  })

  test('keeps vibrato at a natural amount and flattens it at full strength', () => {
    const vibrato = sing(2, (time) => detuned(30 + 45 * Math.sin(2 * Math.PI * 5.5 * time)))
    const spread = (voice: Float32Array) => {
      const values = [...detectPitch(voice, SAMPLE_RATE).f0.slice(50, 150)].filter((value) => value > 0).sort((a, b) => a - b)
      return cents(values[Math.floor(values.length * 0.9)], values[Math.floor(values.length * 0.1)])
    }
    expect(spread(tune(vibrato, { amount: 0.5 }))).toBeGreaterThan(50)
    expect(spread(tune(vibrato, { amount: 1 }))).toBeLessThan(25)
  })

  test.each([0.5, 1])('settles on the closest note when the start of it wobbles (amount %d)', (amount) => {
    const B3 = 440 * 2 ** (-10 / 12)
    const wobbly = sing(0.9, (time) => B3 * 2 ** ((0.4 + 0.25 * Math.sin(2 * Math.PI * 5.5 * time)) / 12))
    expect(Math.abs(cents(pitchBetween(tune(wobbly, { amount }), 0.35, 0.8), B3))).toBeLessThan(15)
  })

  test('follows a song that is not tuned to A = 440', () => {
    const tuned = tune(sing(1.5, () => detuned(50)), { referenceCents: 20 })
    expect(Math.abs(cents(pitchBetween(tuned, 0.3, 1.2), detuned(20)))).toBeLessThan(6)
  })

  test('moves the whole voice lower, and tunes only the chosen part', () => {
    const tuned = tune(sing(3, () => detuned(40)), { transpose: -3, parts: [{ start: 1, end: 2 }] })
    expect(cents(pitchBetween(tuned, 1.2, 1.8), A3)).toBeCloseTo(-300, -1)
    expect(cents(pitchBetween(tuned, 2.3, 2.7), A3)).toBeCloseTo(-260, -1)
  })

  test('moves the voice even with autotune off', () => {
    const tuned = tune(sing(1.5, () => detuned(40)), { transpose: 2, amount: 0 })
    expect(cents(pitchBetween(tuned, 0.3, 1.2), A3)).toBeCloseTo(240, -1)
  })

  test('keeps the length and level of the voice', () => {
    const voice = join(silence(0.3), sing(1, () => detuned(45)), silence(0.3))
    const tuned = tune(voice)
    const power = (signal: Float32Array) => Math.sqrt(signal.reduce((sum, value) => sum + value * value, 0) / signal.length)
    expect(tuned.length).toBe(voice.length)
    expect(power(tuned) / power(voice)).toBeCloseTo(1, 1)
  })
})
