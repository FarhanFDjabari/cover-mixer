import { applyFilters, type Filter } from './filters'

export const LOUDNESS_BLOCK_SECONDS = 0.4
export const LOUDNESS_STEP_SECONDS = 0.1
const HEARING: readonly Filter[] = [
  { type: 'highshelf', frequency: 1682, gainDb: 4 },
  { type: 'highpass', frequency: 38, q: 0.5 },
]
/** Where the ear picks out words. */
export const VOICE_BAND: readonly Filter[] = [
  { type: 'highpass', frequency: 400 },
  { type: 'lowpass', frequency: 4000 },
]
const ABSOLUTE_GATE = -70
const RELATIVE_GATE = -10

export const toLufs = (power: number) => -0.691 + 10 * Math.log10(power)

/** Power of each short stretch as the ear weighs it (after ITU-R BS.1770), for a mono signal played from two speakers. */
export function loudnessBlocks(signal: Float32Array, sampleRate: number, weighting = HEARING): Float32Array<ArrayBuffer> {
  const weighted = applyFilters(signal, sampleRate, weighting)
  const size = Math.round(LOUDNESS_BLOCK_SECONDS * sampleRate)
  const step = Math.round(LOUDNESS_STEP_SECONDS * sampleRate)
  return Float32Array.from({ length: Math.max(0, Math.floor((weighted.length - size) / step) + 1) }, (_, block) => {
    let sum = 0
    for (let n = block * step; n < block * step + size; n++) sum += weighted[n] * weighted[n]
    return (2 * sum) / size
  })
}

/** Loudness in LUFS, ignoring silence and stretches much quieter than the rest. */
export function gatedLoudness(powers: Float32Array): number {
  const mean = (values: Float32Array) => values.reduce((sum, value) => sum + value, 0) / values.length
  const audible = powers.filter((power) => toLufs(power) > ABSOLUTE_GATE)
  if (audible.length === 0) return -Infinity
  const gate = toLufs(mean(audible)) + RELATIVE_GATE
  return toLufs(mean(audible.filter((power) => toLufs(power) > gate)))
}

export const measureLoudness = (signal: Float32Array, sampleRate: number) => gatedLoudness(loudnessBlocks(signal, sampleRate))
