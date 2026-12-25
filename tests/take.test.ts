import { describe, expect, test } from 'vitest'
import { cutTake, insertTake } from '../src/take'

const RATE = 1000
const filled = (seconds: number, value: number) => new Float32Array(seconds * RATE).fill(value)

describe('insertTake', () => {
  test('uses the take as the voice when there is none yet', () => {
    const { samples, offset } = insertTake(null, { samples: filled(2, 0.5), offset: 12 }, RATE)
    expect(offset).toBe(12)
    expect(samples.length).toBe(2 * RATE)
    expect(samples[RATE]).toBe(0.5)
  })

  test('replaces only the part that was sung again', () => {
    const { samples, offset } = insertTake({ samples: filled(10, 0.2), offset: 5 }, { samples: filled(2, 0.5), offset: 8 }, RATE)
    const at = (songTime: number) => samples[Math.round((songTime - offset) * RATE)]
    expect(offset).toBe(5)
    expect(samples.length).toBe(10 * RATE)
    expect([at(7.9), at(9), at(10.1)].map((value) => value.toFixed(2))).toEqual(['0.20', '0.50', '0.20'])
  })

  test('grows the voice when singing before or after it, with silence between', () => {
    const before = insertTake({ samples: filled(2, 0.2), offset: 10 }, { samples: filled(2, 0.5), offset: 4 }, RATE)
    expect([before.offset, before.samples.length, before.samples[1000], before.samples[3000]]).toEqual([4, 8 * RATE, 0.5, 0])
    const after = insertTake({ samples: filled(2, 0.2), offset: 10 }, { samples: filled(2, 0.5), offset: 14 }, RATE)
    expect([after.offset, after.samples.length, after.samples[3000], after.samples[5000]]).toEqual([10, 6 * RATE, 0, 0.5])
  })

  test('blends the edges so there is no click', () => {
    const { samples } = insertTake({ samples: filled(4, -0.5), offset: 0 }, { samples: filled(2, 0.5), offset: 1 }, RATE)
    const biggestJump = samples.reduce((most, value, n) => (n ? Math.max(most, Math.abs(value - samples[n - 1])) : 0), 0)
    expect(biggestJump).toBeLessThan(0.2)
  })

  test('does not change the earlier voice', () => {
    const earlier = filled(4, 0.2)
    insertTake({ samples: earlier, offset: 0 }, { samples: filled(1, 0.5), offset: 1 }, RATE)
    expect(earlier).toEqual(filled(4, 0.2))
  })
})

describe('cutTake', () => {
  // Recording started at clock time 100 s. The song started at clock time 101 s.
  const recorded = { chunks: [filled(4, 0.1), filled(4, 0.3)], firstFrame: 100 * RATE }

  test('keeps what was sung between two moments of the song, allowing for the delay', () => {
    const take = cutTake(recorded, { songStart: 101, from: 2, to: 5, delay: 0.2 }, RATE)
    expect(take.length).toBe(3 * RATE)
    // Song time 2 s plus the delay is 3.2 s into the recording, so the level changes 0.8 s into the take.
    expect(take[790]).toBeCloseTo(0.1)
    expect(take[810]).toBeCloseTo(0.3)
  })

  test('fills with silence where nothing was captured', () => {
    const take = cutTake(recorded, { songStart: 101, from: 6, to: 9, delay: 0 }, RATE)
    expect([take.length, take[500].toFixed(1), take[2500]]).toEqual([3 * RATE, '0.3', 0])
  })
})
