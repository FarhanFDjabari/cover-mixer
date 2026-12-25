export const SAMPLE_RATE = 44100

/** A buzzy, vowel-like tone. `frequency` may vary over time. */
export function sing(seconds: number, frequency: (time: number) => number, level = 0.3) {
  const out = new Float32Array(Math.round(seconds * SAMPLE_RATE))
  let phase = 0
  for (let n = 0; n < out.length; n++) {
    phase += (2 * Math.PI * frequency(n / SAMPLE_RATE)) / SAMPLE_RATE
    let value = 0
    for (let harmonic = 1; harmonic <= 12; harmonic++) value += Math.sin(phase * harmonic) / harmonic
    out[n] = value * level * 0.6
  }
  return out
}

export function chord(seconds: number, midiNotes: readonly number[], detuneCents = 0) {
  const out = new Float32Array(Math.round(seconds * SAMPLE_RATE))
  for (const note of midiNotes) {
    const tone = sing(seconds, () => 440 * 2 ** ((note - 69 + detuneCents / 100) / 12), 0.1)
    for (let n = 0; n < out.length; n++) out[n] += tone[n]
  }
  return out
}

export function join(...signals: readonly Float32Array[]) {
  const out = new Float32Array(signals.reduce((total, signal) => total + signal.length, 0))
  let at = 0
  for (const signal of signals) {
    out.set(signal, at)
    at += signal.length
  }
  return out
}

export const silence = (seconds: number) => new Float32Array(Math.round(seconds * SAMPLE_RATE))
export const cents = (a: number, b: number) => 1200 * Math.log2(a / b)

export function median(values: Iterable<number>) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}
