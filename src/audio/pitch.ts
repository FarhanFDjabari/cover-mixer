import { decimate } from './filters'

export const HOP_SECONDS = 0.01
const LOWEST_HZ = 70
const HIGHEST_HZ = 900
const WINDOW_SECONDS = 0.025
const COARSE_FACTOR = 4
const CLEAR_DIP = 0.12
const VOICED_DIP = 0.25
const QUIET_RATIO = 0.03
const MIN_VOICED_FRAMES = 5

export interface PitchTrack {
  /** Samples between frames. */
  hop: number
  /** Frequency per frame in Hz, or 0 where there is no clear note. */
  f0: Float32Array
}

function difference(signal: Float32Array, start: number, window: number, lag: number) {
  let sum = 0
  for (let n = start; n < start + window; n++) {
    const delta = signal[n] - signal[n + lag]
    sum += delta * delta
  }
  return sum
}

/** The YIN method: returns the lag of the clearest repeat, or 0. */
function findLag(signal: Float32Array, start: number, window: number, minLag: number, maxLag: number, scratch: Float32Array) {
  let running = 0
  let best = 0
  for (let lag = 1; lag <= maxLag + 1; lag++) {
    const value = difference(signal, start, window, lag)
    running += value
    scratch[lag] = running > 0 ? (value * lag) / running : 1
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    const isDip = scratch[lag] <= scratch[lag - 1] && scratch[lag] < scratch[lag + 1]
    if (isDip && scratch[lag] < CLEAR_DIP) return lag
    if (isDip && (best === 0 || scratch[lag] < scratch[best])) best = lag
  }
  return best > 0 && scratch[best] < VOICED_DIP ? best : 0
}

function refineLag(signal: Float32Array, start: number, window: number, coarseLag: number) {
  const reach = COARSE_FACTOR + 1
  const costs = Array.from({ length: reach * 2 + 1 }, (_, n) => difference(signal, start, window, coarseLag - reach + n))
  const at = costs.indexOf(Math.min(...costs))
  if (at === 0 || at === costs.length - 1) return coarseLag
  const [before, here, after] = [costs[at - 1], costs[at], costs[at + 1]]
  const curve = before - 2 * here + after
  return coarseLag - reach + at + (curve > 0 ? (0.5 * (before - after)) / curve : 0)
}

function energy(signal: Float32Array, start: number, length: number) {
  let sum = 0
  for (let n = Math.max(0, start); n < Math.min(signal.length, start + length); n++) sum += signal[n] * signal[n]
  return Math.sqrt(sum / length)
}

/** Fixes frames that jumped an octave and drops very short notes. */
function tidy(raw: Float32Array): Float32Array {
  const fixed = raw.map((value, frame) => {
    if (value === 0) return 0
    const near = [...raw.subarray(Math.max(0, frame - 4), frame + 5)].filter((other) => other > 0).sort((a, b) => a - b)
    const middle = near[Math.floor(near.length / 2)]
    const octaves = Math.round(Math.log2(value / middle))
    return value / 2 ** octaves
  })
  let start = -1
  for (let frame = 0; frame <= fixed.length; frame++) {
    const voiced = frame < fixed.length && fixed[frame] > 0
    if (voiced && start < 0) start = frame
    if (!voiced && start >= 0) {
      if (frame - start < MIN_VOICED_FRAMES) fixed.fill(0, start, frame)
      start = -1
    }
  }
  return fixed
}

export function detectPitch(voice: Float32Array, sampleRate: number): PitchTrack {
  const hop = Math.round(sampleRate * HOP_SECONDS)
  const frames = Math.floor(voice.length / hop)
  const coarse = decimate(voice, sampleRate, COARSE_FACTOR)
  const coarseRate = sampleRate / COARSE_FACTOR
  const window = Math.round(coarseRate * WINDOW_SECONDS)
  const minLag = Math.floor(coarseRate / HIGHEST_HZ)
  const maxLag = Math.ceil(coarseRate / LOWEST_HZ)
  const span = window + maxLag + 2

  const levels = Float32Array.from({ length: frames }, (_, frame) => energy(coarse, Math.round((frame * hop) / COARSE_FACTOR - window / 2), window))
  const loud = Float32Array.from(levels).sort()[Math.floor(frames * 0.95)] ?? 0

  const scratch = new Float32Array(maxLag + 2)
  const f0 = new Float32Array(frames)
  for (let frame = 0; frame < frames; frame++) {
    if (levels[frame] === 0 || levels[frame] < loud * QUIET_RATIO) continue
    const start = Math.round((frame * hop) / COARSE_FACTOR - span / 2)
    if (start < 0 || start + span >= coarse.length) continue
    const lag = findLag(coarse, start, window, minLag, maxLag, scratch)
    if (lag === 0) continue
    const fullStart = start * COARSE_FACTOR
    const fullWindow = window * COARSE_FACTOR
    if (fullStart + fullWindow + (lag + 2) * COARSE_FACTOR >= voice.length) continue
    f0[frame] = sampleRate / refineLag(voice, fullStart, fullWindow, lag * COARSE_FACTOR)
  }
  return { hop, f0: tidy(f0) }
}
