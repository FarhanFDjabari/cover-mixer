/** The kept section of the song, in seconds. */
export interface Cut {
  start: number
  end: number
}

const SHORTEST_CUT = 1
const SNAP_SECONDS = 0.05
const VOICE_ROOM_SECONDS = 2
const SUNG_PEAK = 0.1
const FADE_IN_SECONDS = 0.5
const FADE_OUT_SECONDS = 1.5

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** A cut that keeps everything is no cut. */
const tidy = ({ start, end }: Cut, length: number): Cut | null => (start <= SNAP_SECONDS && end >= length - SNAP_SECONDS ? null : { start, end })

export const keptRange = (cut: Cut | null, length: number): Cut => cut ?? { start: 0, end: length }

export function moveEdge(cut: Cut | null, edge: keyof Cut, time: number, length: number): Cut | null {
  const range = keptRange(cut, length)
  const moved = edge === 'start' ? { ...range, start: clamp(time, 0, range.end - SHORTEST_CUT) } : { ...range, end: clamp(time, range.start + SHORTEST_CUT, length) }
  return tidy(moved, length)
}

/** Keeps the section where the recording has singing, plus a little room on both sides. */
export function fitToVoice(peaks: readonly number[], voiceLength: number, offset: number, songLength: number): Cut | null {
  const first = peaks.findIndex((peak) => peak > SUNG_PEAK)
  if (first < 0) return null
  const last = peaks.findLastIndex((peak) => peak > SUNG_PEAK)
  const step = voiceLength / peaks.length
  const start = clamp(offset + first * step - VOICE_ROOM_SECONDS, 0, songLength)
  const end = clamp(offset + (last + 1) * step + VOICE_ROOM_SECONDS, 0, songLength)
  return end - start < SHORTEST_CUT ? null : tidy({ start, end }, songLength)
}

/** Volume over time from `position` on: soft fades where the song was cut, none at its natural ends. */
export function fadePoints(cut: Cut | null, position: number, length: number): { time: number; gain: number }[] {
  const { start, end } = keptRange(cut, length)
  const longest = (end - start) / 3
  const fadeIn = start > 0 ? Math.min(FADE_IN_SECONDS, longest) : 0
  const fadeOut = end < length ? Math.min(FADE_OUT_SECONDS, longest) : 0
  const gainAt = (time: number) => {
    const rising = fadeIn > 0 ? (time - start) / fadeIn : 1
    const falling = fadeOut > 0 ? (end - time) / fadeOut : 1
    return clamp(Math.min(rising, falling), 0, 1)
  }
  return [position, start + fadeIn, end - fadeOut, end].filter((time) => time >= position).map((time) => ({ time, gain: gainAt(time) }))
}
