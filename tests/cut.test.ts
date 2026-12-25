import { describe, expect, test } from 'vitest'
import { fadePoints, fitToVoice, moveEdge } from '../src/cut'

const SONG = 200

describe('moveEdge', () => {
  test('cuts the start and keeps the end', () => {
    expect(moveEdge(null, 'start', 45, SONG)).toEqual({ start: 45, end: SONG })
  })

  test('returns to the full song when both edges are back at the ends', () => {
    expect(moveEdge({ start: 0, end: 90 }, 'end', SONG + 5, SONG)).toBeNull()
  })

  test('never lets the edges cross', () => {
    expect(moveEdge({ start: 40, end: 60 }, 'start', 100, SONG)).toEqual({ start: 59, end: 60 })
    expect(moveEdge({ start: 40, end: 60 }, 'end', 10, SONG)).toEqual({ start: 40, end: 41 })
  })
})

describe('fitToVoice', () => {
  const peaks = [0, 0.01, 0.8, 1, 0.02, 0.6, 0.01, 0, 0, 0]

  test('keeps the sung section with a little room on both sides', () => {
    // Ten peaks over 100 seconds: singing runs from 20 s to 60 s of the recording.
    expect(fitToVoice(peaks, 100, 30, SONG)).toEqual({ start: 48, end: 92 })
  })

  test('stays inside the song', () => {
    expect(fitToVoice(peaks, 100, 150, SONG)).toEqual({ start: 168, end: SONG })
    expect(fitToVoice(peaks, 100, -19, SONG)).toEqual({ start: 0, end: 43 })
  })

  test('keeps the full song when the voice is silent or outside it', () => {
    expect(fitToVoice([0, 0], 100, 0, SONG)).toBeNull()
    expect(fitToVoice(peaks, 100, 500, SONG)).toBeNull()
  })
})

describe('fadePoints', () => {
  test('fades in and out where the song was cut', () => {
    const points = fadePoints({ start: 40, end: 60 }, 40, SONG)
    expect(points.map(({ gain }) => gain)).toEqual([0, 1, 1, 0])
    expect(points.map(({ time }) => time)).toEqual([40, 40.5, 58.5, 60])
  })

  test('starts at the right volume when playing from inside a fade', () => {
    expect(fadePoints({ start: 40, end: 60 }, 59.25, SONG)).toEqual([{ time: 59.25, gain: 0.5 }, { time: 60, gain: 0 }])
  })

  test('leaves the natural start and end of the song alone', () => {
    expect(fadePoints(null, 0, SONG).every(({ gain }) => gain === 1)).toBe(true)
  })
})
