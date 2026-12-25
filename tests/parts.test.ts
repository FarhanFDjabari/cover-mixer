import { describe, expect, test } from 'vitest'
import { findPeaks } from '../src/audio/load'
import { limiterCurve } from '../src/audio/mixer'
import { addPart } from '../src/parts'

describe('addPart', () => {
  test('keeps separate parts in song order', () => {
    expect(addPart([{ start: 10, end: 12 }], { start: 2, end: 4 })).toEqual([{ start: 2, end: 4 }, { start: 10, end: 12 }])
  })

  test('joins parts that overlap', () => {
    const parts = [{ start: 1, end: 3 }, { start: 5, end: 7 }, { start: 9, end: 10 }]
    expect(addPart(parts, { start: 2, end: 6 })).toEqual([{ start: 1, end: 7 }, { start: 9, end: 10 }])
  })

  test('ignores a part too short to hear', () => {
    expect(addPart([], { start: 1, end: 1.1 })).toEqual([])
  })
})

test('limiterCurve never exceeds the ceiling and always rises', () => {
  const curve = [...limiterCurve()]
  expect(Math.max(...curve)).toBeLessThanOrEqual(0.8901)
  expect(curve.every((value, n) => n === 0 || value >= curve[n - 1])).toBe(true)
})

test('findPeaks scales the loudest point to 1', () => {
  expect(findPeaks(Float32Array.of(0, 0.1, -0.5, 0.25), 2)).toEqual([expect.closeTo(0.2), 1])
})
