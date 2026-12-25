export interface Recorded {
  chunks: readonly Float32Array[]
  /** Audio clock frame of the first recorded sample. */
  firstFrame: number
}

export interface PlacedVoice {
  samples: Float32Array<ArrayBuffer>
  /** Where the samples start in the song, in seconds. */
  offset: number
}

interface TakeTiming {
  /** Audio clock time at which the song's 0:00 played. */
  songStart: number
  from: number
  to: number
  /** Time between a sound being played and its recording arriving. */
  delay: number
}

const BLEND_SECONDS = 0.01

/** Cuts what was sung between two moments of the song out of a longer recording. */
export function cutTake({ chunks, firstFrame }: Recorded, { songStart, from, to, delay }: TakeTiming, sampleRate: number): Float32Array<ArrayBuffer> {
  const take = new Float32Array(Math.round((to - from) * sampleRate))
  let at = firstFrame - Math.round((songStart + from + delay) * sampleRate)
  for (const chunk of chunks) {
    const first = Math.max(0, -at)
    const last = Math.min(chunk.length, take.length - at)
    if (last > first) take.set(chunk.subarray(first, last), at + first)
    at += chunk.length
  }
  return take
}

/** Puts a take into the voice, replacing only what it covers. */
export function insertTake(voice: PlacedVoice | null, take: PlacedVoice, sampleRate: number): PlacedVoice {
  if (!voice) return take
  const offset = Math.min(voice.offset, take.offset)
  const voiceAt = Math.round((voice.offset - offset) * sampleRate)
  const takeAt = Math.round((take.offset - offset) * sampleRate)
  const samples = new Float32Array(Math.max(voiceAt + voice.samples.length, takeAt + take.samples.length))
  samples.set(voice.samples, voiceAt)

  const blend = Math.min(Math.round(BLEND_SECONDS * sampleRate), Math.floor(take.samples.length / 2))
  take.samples.forEach((value, n) => {
    const share = Math.min(1, (n + 1) / blend, (take.samples.length - n) / blend)
    samples[takeAt + n] = value * share + samples[takeAt + n] * (1 - share)
  })
  return { samples, offset }
}
