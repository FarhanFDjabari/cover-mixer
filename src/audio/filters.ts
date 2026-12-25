export type FilterType = 'lowpass' | 'highpass' | 'peaking' | 'highshelf'

export interface Filter {
  type: FilterType
  frequency: number
  q?: number
  gainDb?: number
}

/** Second-order filter using the RBJ audio cookbook formulas. */
export function applyFilter(input: Float32Array, sampleRate: number, { type, frequency, q = Math.SQRT1_2, gainDb = 0 }: Filter): Float32Array {
  const omega = (2 * Math.PI * frequency) / sampleRate
  const cos = Math.cos(omega)
  const alpha = Math.sin(omega) / (2 * q)
  const a = 10 ** (gainDb / 40)
  const shelf = 2 * Math.sqrt(a) * alpha

  const coefficients: Record<FilterType, readonly number[]> = {
    lowpass: [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha],
    highpass: [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha],
    peaking: [1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a],
    highshelf: [
      a * (a + 1 + (a - 1) * cos + shelf),
      -2 * a * (a - 1 + (a + 1) * cos),
      a * (a + 1 + (a - 1) * cos - shelf),
      a + 1 - (a - 1) * cos + shelf,
      2 * (a - 1 - (a + 1) * cos),
      a + 1 - (a - 1) * cos - shelf,
    ],
  }
  const [b0, b1, b2, a0, a1, a2] = coefficients[type]

  const out = new Float32Array(input.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let n = 0; n < input.length; n++) {
    const x = input[n]
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    out[n] = y
  }
  return out
}

export const applyFilters = (input: Float32Array, sampleRate: number, filters: readonly Filter[]) =>
  filters.reduce((signal, filter) => applyFilter(signal, sampleRate, filter), input)

/** Lowers the sample rate by a whole factor. */
export function decimate(input: Float32Array, sampleRate: number, factor: number): Float32Array {
  const cutoff = (sampleRate / factor) * 0.4
  const smooth = applyFilters(input, sampleRate, [
    { type: 'lowpass', frequency: cutoff, q: 0.54 },
    { type: 'lowpass', frequency: cutoff, q: 1.31 },
  ])
  return Float32Array.from({ length: Math.floor(input.length / factor) }, (_, n) => smooth[n * factor])
}
