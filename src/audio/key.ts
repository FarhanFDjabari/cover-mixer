import { decimate } from './filters'

export type Mode = 'major' | 'minor' | 'any'

export interface Key {
  /** 0 is C, 11 is B. */
  root: number
  mode: Mode
}

export interface DetectedKey {
  key: Key
  /** How far the song sits from A = 440, in cents. */
  referenceCents: number
}

const FACTOR = 4
const FFT_SIZE = 8192
const LOWEST_HZ = 65
const HIGHEST_HZ = 2000
const TUNING_FROM_HZ = 200
const PEAK_FLOOR = 0.05
// Semitones above a note where its overtones land on a different note name.
const OVERTONES = [3, 5, 6, 7, 9, 10].map((multiple) => 12 * Math.log2(multiple))
const OVERTONE_REACH = 0.25
const PROFILES = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
} as const

function fft(re: Float64Array, im: Float64Array) {
  const size = re.length
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let length = 2; length <= size; length <<= 1) {
    const angle = (-2 * Math.PI) / length
    const half = length / 2
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(angle * k)
      const wi = Math.sin(angle * k)
      for (let start = k; start < size; start += length) {
        const other = start + half
        const tr = re[other] * wr - im[other] * wi
        const ti = re[other] * wi + im[other] * wr
        re[other] = re[start] - tr
        im[other] = im[start] - ti
        re[start] += tr
        im[start] += ti
      }
    }
  }
}

interface Peak {
  midi: number
  weight: number
}

function spectralPeaks(signal: Float32Array, start: number, rate: number): Peak[] {
  const re = new Float64Array(FFT_SIZE)
  const im = new Float64Array(FFT_SIZE)
  for (let n = 0; n < FFT_SIZE; n++) re[n] = (signal[start + n] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / FFT_SIZE))
  fft(re, im)
  const level = (bin: number) => Math.hypot(re[bin], im[bin])

  const from = Math.ceil((LOWEST_HZ * FFT_SIZE) / rate)
  const to = Math.floor((HIGHEST_HZ * FFT_SIZE) / rate)
  const levels = Array.from({ length: to - from + 1 }, (_, n) => level(from + n))
  const loudest = levels.reduce((a, b) => Math.max(a, b), 0)
  if (loudest === 0) return []

  return levels.flatMap((here, n) => {
    const before = levels[n - 1]
    const after = levels[n + 1]
    if (!(here > before && here >= after && here > loudest * PEAK_FLOOR)) return []
    const [a, b, c] = [before, here, after].map((value) => Math.log(value + 1e-12))
    const shift = (0.5 * (a - c)) / (a - 2 * b + c)
    const frequency = ((from + n + shift) * rate) / FFT_SIZE
    return [{ midi: 69 + 12 * Math.log2(frequency / 440), weight: Math.sqrt(here / loudest) }]
  })
}

const withoutOvertones = (peaks: readonly Peak[]) =>
  peaks.filter(({ midi, weight }) => !peaks.some((base) => base.weight > weight && OVERTONES.some((step) => Math.abs(midi - base.midi - step) < OVERTONE_REACH)))

function correlate(a: readonly number[], b: readonly number[]) {
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const [ma, mb] = [mean(a), mean(b)]
  let ab = 0, aa = 0, bb = 0
  a.forEach((value, n) => {
    ab += (value - ma) * (b[n] - mb)
    aa += (value - ma) ** 2
    bb += (b[n] - mb) ** 2
  })
  return ab / Math.sqrt(aa * bb || 1)
}

export function detectKey(music: Float32Array, sampleRate: number): DetectedKey {
  const signal = decimate(music, sampleRate, FACTOR)
  const rate = sampleRate / FACTOR
  const frames = Math.max(1, Math.floor(signal.length / FFT_SIZE))
  const peaks = Array.from({ length: frames }, (_, frame) => spectralPeaks(signal, frame * FFT_SIZE, rate))

  // Average the distance to the nearest semitone as an angle, so +49 and -49 cents stay close.
  const lowest = 69 + 12 * Math.log2(TUNING_FROM_HZ / 440)
  let x = 0, y = 0
  for (const { midi, weight } of peaks.flat()) {
    if (midi < lowest) continue
    x += weight * Math.cos(2 * Math.PI * midi)
    y += weight * Math.sin(2 * Math.PI * midi)
  }
  const reference = Math.atan2(y, x) / (2 * Math.PI)

  const chroma = new Array<number>(12).fill(0)
  for (const { midi, weight } of peaks.flatMap(withoutOvertones)) chroma[((Math.round(midi - reference) % 12) + 12) % 12] += weight

  const candidates = (['major', 'minor'] as const).flatMap((mode) =>
    chroma.map((_, root) => ({ key: { root, mode }, score: correlate(chroma, PROFILES[mode].map((__, n) => PROFILES[mode][(n - root + 12) % 12])) })),
  )
  const best = candidates.reduce((a, b) => (b.score > a.score ? b : a))
  return { key: best.key, referenceCents: reference * 100 }
}
