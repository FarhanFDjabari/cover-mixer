import { applyFilter } from './filters'
import type { Key } from './key'
import { HOP_SECONDS, type PitchTrack } from './pitch'

export interface Part {
  /** Seconds from the start of the voice recording. */
  start: number
  end: number
}

export interface TuneSettings {
  key: Key
  referenceCents: number
  /** 0 leaves the voice alone, 0.5 sounds natural, 1 is the hard autotune effect. */
  amount: number
  /** Where to tune, or null for the whole song. */
  parts: readonly Part[] | null
  /** Moves the whole voice by this many semitones, whatever the other settings. */
  transpose: number
}

const SCALES: Record<Key['mode'], readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  any: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
}
const NATURAL_AMOUNT = 0.5
const NATURAL_GLIDE_SECONDS = 0.08
const VIBRATO_REACH = 9
const STICKINESS = 0.25
const SETTLE_FRAMES = 8
const MARK_SEARCH = 0.25
const FADE_SECONDS = 0.006

interface Run {
  from: number
  to: number
}

const isChosen = (frame: number, parts: readonly Part[] | null) =>
  !parts || parts.some((part) => frame * HOP_SECONDS >= part.start && frame * HOP_SECONDS < part.end)

function findRuns(track: PitchTrack, parts: readonly Part[] | null): Run[] {
  const isActive = (frame: number) => track.f0[frame] > 0 && isChosen(frame, parts)
  const runs: Run[] = []
  let from = -1
  for (let frame = 0; frame <= track.f0.length; frame++) {
    const active = frame < track.f0.length && isActive(frame)
    if (active && from < 0) from = frame
    if (!active && from >= 0) {
      runs.push({ from, to: frame })
      from = -1
    }
  }
  return runs
}

function nearestNote(midi: number, key: Key) {
  const base = Math.floor((midi - key.root) / 12) * 12 + key.root
  const notes = [-12, 0, 12].flatMap((octave) => SCALES[key.mode].map((step) => base + octave + step))
  return notes.reduce((best, note) => (Math.abs(note - midi) < Math.abs(best - midi) ? note : best))
}

/** Semitones to shift each frame of a run. */
function corrections(f0: Float32Array, { key, referenceCents, amount }: TuneSettings): Float32Array {
  const midi = Array.from(f0, (frequency) => 69 + 12 * Math.log2(frequency / 440) - referenceCents / 100)
  const centre = midi.map((_, frame) => {
    const near = midi.slice(Math.max(0, frame - VIBRATO_REACH), frame + VIBRATO_REACH + 1)
    return near.reduce((sum, value) => sum + value, 0) / near.length
  })
  const strength = Math.min(1, amount / NATURAL_AMOUNT)
  const hardness = Math.max(0, (amount - NATURAL_AMOUNT) / (1 - NATURAL_AMOUNT))
  const glide = NATURAL_GLIDE_SECONDS * (1 - hardness)
  const follow = glide > 0 ? 1 - Math.exp(-HOP_SECONDS / glide) : 1

  // The first few frames average over less than a vibrato cycle, so judge the note slightly later.
  let note = nearestNote(centre[Math.min(VIBRATO_REACH, centre.length - 1)], key)
  let doubt = 0
  let smooth = note
  return Float32Array.from(midi, (sung, frame) => {
    const candidate = nearestNote(centre[frame], key)
    const isClearlyCloser = Math.abs(centre[frame] - candidate) + STICKINESS < Math.abs(centre[frame] - note)
    doubt = candidate === note ? 0 : doubt + 1
    if (isClearlyCloser || doubt >= SETTLE_FRAMES) {
      note = candidate
      doubt = 0
    }
    smooth += (note - smooth) * follow
    const heard = centre[frame] + (sung - centre[frame]) * hardness
    return (smooth - heard) * strength
  })
}

function findPeak(signal: Float32Array, from: number, to: number, sign: number) {
  let best = Math.max(1, Math.round(from))
  for (let n = best; n < Math.min(signal.length - 1, to); n++) if (signal[n] * sign > signal[best] * sign) best = n
  const [before, here, after] = [signal[best - 1], signal[best], signal[best + 1]]
  const curve = before - 2 * here + after
  const shift = curve !== 0 ? (0.5 * (before - after)) / curve : 0
  return best + (Math.abs(shift) <= 0.5 ? shift : 0)
}

function sample(signal: Float32Array, at: number) {
  const n = Math.floor(at)
  const t = at - n
  if (n < 1 || n + 2 >= signal.length) return 0
  if (t === 0) return signal[n]
  const [a, b, c, d] = [signal[n - 1], signal[n], signal[n + 1], signal[n + 2]]
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}

/** Marks one point per vocal cycle, so that each cycle can be moved on its own. */
function findMarks(guide: Float32Array, sign: number, start: number, end: number, periodAt: (at: number) => number) {
  const marks = [findPeak(guide, start, start + periodAt(start), sign)]
  while (true) {
    const last = marks[marks.length - 1]
    const period = periodAt(last)
    const expected = last + period
    if (expected + period > end) return marks
    marks.push(findPeak(guide, expected - period * MARK_SEARCH, expected + period * MARK_SEARCH, sign))
  }
}

/**
 * Moves the voice onto the notes of the song's key. Whole vocal cycles are respaced (PSOLA),
 * which changes the pitch without changing the timing or the character of the voice.
 */
export function tuneVoice(voice: Float32Array, sampleRate: number, track: PitchTrack, settings: TuneSettings): Float32Array {
  const out = Float32Array.from(voice)
  const { parts, transpose } = settings
  if (settings.amount <= 0 && transpose === 0) return out

  const guide = applyFilter(voice, sampleRate, { type: 'lowpass', frequency: 1000 })
  let highest = 0, lowest = 0
  for (const value of guide) {
    highest = Math.max(highest, value)
    lowest = Math.min(lowest, value)
  }
  const sign = highest >= -lowest ? 1 : -1
  const fade = Math.round(FADE_SECONDS * sampleRate)

  for (const { from, to } of findRuns(track, transpose === 0 ? parts : null)) {
    const f0 = track.f0.slice(from, to)
    const shifts = corrections(f0, settings).map((shift, frame) => (isChosen(from + frame, parts) ? shift : 0) + transpose)
    const frameAt = (at: number) => Math.min(f0.length - 1, Math.max(0, Math.round(at / track.hop) - from))
    const marks = findMarks(guide, sign, from * track.hop, to * track.hop, (at) => sampleRate / f0[frameAt(at)])
    if (marks.length < 4) continue

    const first = Math.ceil(marks[0])
    const end = Math.floor(marks[marks.length - 1])
    const sum = new Float32Array(end - first)
    const weights = new Float32Array(end - first)
    let nearest = 0
    let at = marks[0]
    while (at < end) {
      while (nearest < marks.length - 1 && Math.abs(marks[nearest + 1] - at) < Math.abs(marks[nearest] - at)) nearest++
      const mark = marks[nearest]
      const right = (marks[nearest + 1] ?? mark * 2 - marks[nearest - 1]) - mark
      const left = mark - (marks[nearest - 1] ?? mark * 2 - marks[nearest + 1])
      for (let n = Math.max(first, Math.ceil(at - left)); n < Math.min(end, at + right); n++) {
        const offset = n - at
        const weight = 0.5 + 0.5 * Math.cos((Math.PI * offset) / (offset < 0 ? left : right))
        sum[n - first] += sample(voice, mark + offset) * weight
        weights[n - first] += weight
      }
      at += right / 2 ** (shifts[frameAt(at)] / 12)
    }

    for (let n = 0; n < sum.length; n++) {
      if (weights[n] < 0.05) continue
      const blend = Math.min(1, n / fade, (sum.length - n) / fade)
      out[first + n] = (sum[n] / weights[n]) * blend + voice[first + n] * (1 - blend)
    }
  }
  return out
}
