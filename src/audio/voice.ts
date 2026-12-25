import { applyFilter, applyFilters } from './filters'
import { measureLoudness } from './loudness'

/** Every processed voice leaves here at this loudness, so the mix can place it predictably. */
export const VOICE_LUFS = -20

const BLOCK_SECONDS = 0.005
const RIDE_STEP_SECONDS = 0.05
const RIDE_REACH = 6
const RIDE_SMOOTHING = 3
const RIDE_FLOOR_DB = 32
const RIDE_MAX_BOOST_DB = 20
const db = (value: number) => 20 * Math.log10(Math.max(value, 1e-6))
const gain = (decibels: number) => 10 ** (decibels / 20)

function blockLevels(signal: Float32Array, size: number) {
  return Float32Array.from({ length: Math.ceil(signal.length / size) }, (_, block) => {
    const end = Math.min(signal.length, (block + 1) * size)
    let sum = 0
    for (let n = block * size; n < end; n++) sum += signal[n] * signal[n]
    return db(Math.sqrt(sum / size))
  })
}

/** Smooths decibel changes, falling at one speed and recovering at another. */
function smoothGains(gains: Float32Array, fallSeconds: number, riseSeconds: number) {
  const coefficient = (seconds: number) => 1 - Math.exp(-BLOCK_SECONDS / seconds)
  const fall = coefficient(fallSeconds)
  const rise = coefficient(riseSeconds)
  let value = gains[0] ?? 0
  return gains.map((target) => (value += (target - value) * (target < value ? fall : rise)))
}

function applyGains(signal: Float32Array, decibels: Float32Array, size: number) {
  const gains = decibels.map(gain)
  return signal.map((value, n) => {
    const at = Math.max(0, n / size - 0.5)
    const block = Math.min(gains.length - 1, Math.floor(at))
    const next = Math.min(gains.length - 1, block + 1)
    return value * (gains[block] + (gains[next] - gains[block]) * (at - block))
  })
}

/** Removes rumble and turns down background noise between phrases. */
export function cleanVoice(voice: Float32Array, sampleRate: number): Float32Array {
  const signal = applyFilters(voice, sampleRate, [{ type: 'highpass', frequency: 85 }])
  const size = Math.round(BLOCK_SECONDS * sampleRate)
  const levels = blockLevels(signal, size)
  const audible = [...levels].filter((level) => level > -90).sort((a, b) => a - b)
  if (audible.length === 0) return signal

  const at = (share: number) => audible[Math.min(audible.length - 1, Math.floor(audible.length * share))]
  const threshold = Math.min(at(0.1) + 10, at(0.95) - 30)
  const wanted = levels.map((level) => Math.max(-18, Math.min(0, (level - threshold) * 1.5)))
  // Open a moment early so the first consonant of a phrase is not clipped.
  const early = 4
  const ahead = wanted.map((value, block) => wanted.subarray(block, block + early).reduce((a, b) => Math.max(a, b), value))
  return applyGains(signal, smoothGains(ahead, 0.12, 0.004), size)
}

function softenEss(voice: Float32Array, sampleRate: number) {
  const size = Math.round(BLOCK_SECONDS * sampleRate)
  const hiss = applyFilter(voice, sampleRate, { type: 'highpass', frequency: 5500 })
  const levels = blockLevels(voice, size)
  const reduction = blockLevels(hiss, size).map((level, block) => (level < -60 ? 0 : -Math.min(8, Math.max(0, (level - levels[block] + 7) * 1.5))))
  const softened = applyGains(hiss, smoothGains(reduction, 0.002, 0.04), size)
  return voice.map((value, n) => value - hiss[n] + softened[n])
}

function compress(voice: Float32Array, sampleRate: number, threshold: number, ratio: number, attack: number, release: number) {
  const size = Math.round(BLOCK_SECONDS * sampleRate)
  const wanted = blockLevels(voice, size).map((level) => -Math.max(0, level - threshold) * (1 - 1 / ratio))
  return applyGains(voice, smoothGains(wanted, attack, release), size)
}

function setLoudness(voice: Float32Array, sampleRate: number) {
  const loudness = measureLoudness(voice, sampleRate)
  if (loudness === -Infinity) return voice
  const change = gain(VOICE_LUFS - loudness)
  return voice.map((value) => value * change)
}

/** Lifts quiet phrases and lowers loud ones towards one level, like a hand on the volume fader. */
function ridePhrases(voice: Float32Array, sampleRate: number) {
  const size = Math.round(RIDE_STEP_SECONDS * sampleRate)
  const levels = blockLevels(voice, size)
  const loud = Float32Array.from(levels).sort()[Math.floor(levels.length * 0.95)] ?? 0
  const isSung = levels.map((level) => (level > loud - RIDE_FLOOR_DB ? 1 : 0))
  const near = (values: Float32Array, step: number, reach: number) => values.subarray(Math.max(0, step - reach), step + reach + 1)

  const wanted = levels.map((_, step) => {
    if (!isSung[step]) return NaN
    const sung = near(levels, step, RIDE_REACH).filter((level) => level > loud - RIDE_FLOOR_DB)
    const phrase = 10 * Math.log10(sung.reduce((sum, level) => sum + 10 ** (level / 10), 0) / sung.length)
    return Math.min(RIDE_MAX_BOOST_DB, Math.max(-RIDE_MAX_BOOST_DB, loud - phrase))
  })
  // Between phrases, use the lower of the two neighbours so breaths and noise are not lifted.
  const after = Float32Array.from(wanted)
  for (let step = after.length - 2; step >= 0; step--) if (Number.isNaN(after[step])) after[step] = after[step + 1]
  let before = NaN
  const held = wanted.map((value, step) => {
    if (!Number.isNaN(value)) return (before = value)
    const neighbours = [before, after[step]].filter((gainDb) => !Number.isNaN(gainDb))
    return neighbours.length ? Math.min(...neighbours) : 0
  })
  const smooth = held.map((_, step) => {
    const window = near(held, step, RIDE_SMOOTHING)
    return window.reduce((sum, value) => sum + value, 0) / window.length
  })
  return applyGains(voice, smooth, size)
}

/** Shapes the tone and evens out the volume. */
export function polishVoice(voice: Float32Array, sampleRate: number): Float32Array {
  const toned = applyFilters(softenEss(voice, sampleRate), sampleRate, [
    { type: 'peaking', frequency: 300, q: 1, gainDb: -2.5 },
    { type: 'peaking', frequency: 3500, q: 0.8, gainDb: 2 },
    { type: 'highshelf', frequency: 10000, gainDb: 2 },
  ])
  const level = setLoudness(toned, sampleRate)
  const evened = ridePhrases(level, sampleRate)
  return setLoudness(compress(setLoudness(evened, sampleRate), sampleRate, VOICE_LUFS - 2, 3, 0.006, 0.12), sampleRate)
}

export const PRESENCE_STEP_SECONDS = 0.05
const PRESENCE_SILENT_DB = -42
const PRESENCE_SUNG_DB = -32
const PRESENCE_EARLY_STEPS = 2

/** How much singing there is over time, from 0 to 1. It rises just before a phrase and falls slowly after it. */
export function singingPresence(voice: Float32Array, sampleRate: number): Float32Array<ArrayBuffer> {
  const levels = blockLevels(voice, Math.round(PRESENCE_STEP_SECONDS * sampleRate))
  const sung = levels.map((level) => Math.min(1, Math.max(0, (level - PRESENCE_SILENT_DB) / (PRESENCE_SUNG_DB - PRESENCE_SILENT_DB))))
  let value = 0
  const smooth = Array.from(sung, (_, step) => {
    const target = Math.max(...sung.subarray(step, step + PRESENCE_EARLY_STEPS + 1))
    value += (target - value) * (target > value ? 0.6 : 0.12)
    return value
  })
  return Float32Array.from([...smooth, 0])
}
