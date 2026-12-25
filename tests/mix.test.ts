import { describe, expect, test } from 'vitest'
import { detectKey } from '../src/audio/key'
import { measureLoudness } from '../src/audio/loudness'
import { cleanVoice, polishVoice, VOICE_LUFS } from '../src/audio/voice'
import { encodeWav } from '../src/audio/wav'
import { chord, join, SAMPLE_RATE, silence, sing } from './signals'

const progression = (detune = 0) =>
  join(chord(1.5, [57, 60, 64], detune), chord(1.5, [53, 57, 60], detune), chord(1.5, [55, 59, 62], detune), chord(1.5, [52, 55, 59], detune), chord(2, [57, 60, 64], detune))

const rms = (signal: Float32Array) => Math.sqrt(signal.reduce((sum, value) => sum + value * value, 0) / signal.length)

describe('detectKey', () => {
  test('finds the key of a chord progression', () => {
    const { key } = detectKey(progression(), SAMPLE_RATE)
    expect([{ root: 9, mode: 'minor' }, { root: 0, mode: 'major' }]).toContainEqual(key)
  })

  test.each([
    { name: 'D major', chords: [[62, 66, 69], [55, 59, 62], [57, 61, 64], [62, 66, 69]], fits: [{ root: 2, mode: 'major' }, { root: 11, mode: 'minor' }] },
    { name: 'E flat major', chords: [[63, 67, 70], [60, 63, 67], [56, 60, 63], [58, 62, 65], [63, 67, 70]], fits: [{ root: 3, mode: 'major' }, { root: 0, mode: 'minor' }] },
  ])('finds the notes of $name', ({ chords, fits }) => {
    expect(fits).toContainEqual(detectKey(join(...chords.map((notes) => chord(1.5, notes))), SAMPLE_RATE).key)
  })

  test('finds how far the song is from A = 440', () => {
    expect(detectKey(progression(25), SAMPLE_RATE).referenceCents).toBeCloseTo(25, -1)
    expect(Math.abs(detectKey(progression(), SAMPLE_RATE).referenceCents)).toBeLessThan(5)
  })
})

describe('voice processing', () => {
  test('turns down background noise between phrases and keeps the singing', () => {
    const phrase = sing(1, () => 220)
    const noisy = join(silence(1), phrase, silence(1)).map((value, n) => value + (((Math.sin(n * 127.1) * 43758.5453) % 1) * 0.004))
    const cleaned = cleanVoice(noisy, SAMPLE_RATE)
    expect(rms(cleaned.slice(0, 0.8 * SAMPLE_RATE)) / rms(noisy.slice(0, 0.8 * SAMPLE_RATE))).toBeLessThan(0.4)
    const middle = [1.2 * SAMPLE_RATE, 1.8 * SAMPLE_RATE] as const
    expect(rms(cleaned.slice(...middle)) / rms(noisy.slice(...middle))).toBeGreaterThan(0.9)
  })

  test('evens out loud and quiet phrases to a fixed loudness', () => {
    const uneven = join(sing(2, () => 220, 0.08), sing(2, () => 220, 0.6))
    const polished = polishVoice(uneven, SAMPLE_RATE)
    const gap = (signal: Float32Array) => rms(signal.slice(2.5 * SAMPLE_RATE, 3.5 * SAMPLE_RATE)) / rms(signal.slice(0.5 * SAMPLE_RATE, 1.5 * SAMPLE_RATE))
    expect(gap(polished)).toBeLessThan(gap(uneven) * 0.6)
    expect(measureLoudness(polished, SAMPLE_RATE)).toBeCloseTo(VOICE_LUFS, 0)
  })

  test('survives a silent recording', () => {
    const silent = silence(1)
    expect([...polishVoice(cleanVoice(silent, SAMPLE_RATE), SAMPLE_RATE)].every((value) => value === 0)).toBe(true)
  })
})

test('measureLoudness reads a 997 Hz full-scale sine as about 0 LUFS', () => {
  const tone = Float32Array.from({ length: SAMPLE_RATE * 2 }, (_, n) => Math.sin((2 * Math.PI * 997 * n) / SAMPLE_RATE))
  expect(measureLoudness(tone, SAMPLE_RATE)).toBeCloseTo(0, 0)
})

test('encodeWav writes a readable stereo header and clamps samples', () => {
  const view = new DataView(encodeWav([Float32Array.of(0, 2), Float32Array.of(-2, 0.5)], SAMPLE_RATE))
  const text = (at: number) => String.fromCharCode(...[0, 1, 2, 3].map((n) => view.getUint8(at + n)))
  expect([text(0), text(8), text(36)]).toEqual(['RIFF', 'WAVE', 'data'])
  expect(view.getUint16(22, true)).toBe(2)
  expect(view.getUint32(24, true)).toBe(SAMPLE_RATE)
  expect(view.getUint32(40, true)).toBe(8)
  expect([44, 46, 48].map((at) => view.getInt16(at, true))).toEqual([0, -32767, 32767])
})
