import type { Cut } from '../cut'
import { gatedLoudness, LOUDNESS_BLOCK_SECONDS, LOUDNESS_STEP_SECONDS, toLufs } from './loudness'
import { PRESENCE_STEP_SECONDS, VOICE_LUFS } from './voice'

export interface BalanceSettings {
  /** 0 is silent, 50 is the automatic level, 100 is the loudest. */
  musicVolume: number
  voiceVolume: number
  /** How much the music steps back while there is singing, 0 to 100. */
  room: number
  reverb: number
  /** Loudness of the music while there is singing. */
  musicLoudness: number
  /** The same, counting only the range where words are heard. */
  musicBand: number
  voiceBand: number
}

const TARGET_LUFS = -14
const LEAD_DB = 2
const BAND_LEAD_DB = 5
const NORMAL_VOLUME = 50
const MAX_BOOST_DB = 12
const MAX_ROOM_LEAD_DB = 14
const MAX_DUCK_DB = 20
const REVERB_MIN_DB = -26
const REVERB_MAX_DB = -6
const FEWEST_BLOCKS = 5

const fromDb = (decibels: number) => 10 ** (decibels / 20)

/** Turns a volume slider into a gain, where the middle changes nothing. */
export const volumeGain = (volume: number) =>
  volume <= NORMAL_VOLUME ? volume / NORMAL_VOLUME : fromDb(((volume - NORMAL_VOLUME) / NORMAL_VOLUME) * MAX_BOOST_DB)

/** How far to raise the voice by itself against the music, in dB. Bass can hide in one measure and guitars in the other, so both must be met. */
function voiceLift({ musicLoudness, musicBand, voiceBand }: BalanceSettings) {
  const overall = Number.isFinite(musicLoudness) ? musicLoudness + LEAD_DB - VOICE_LUFS : 0
  const words = Number.isFinite(musicBand) && Number.isFinite(voiceBand) ? musicBand + BAND_LEAD_DB - voiceBand : overall
  return Math.max(overall, words)
}

/** Turns the sliders into gains. Turning a track up never makes the whole song louder than the automatic mix. */
export function mixGains(settings: BalanceSettings) {
  const { musicLoudness, reverb } = settings
  const music = volumeGain(settings.musicVolume)
  const voice = volumeGain(settings.voiceVolume)
  const lift = voiceLift(settings)
  const power = (musicGain: number, voiceGain: number) => musicGain ** 2 * 10 ** (musicLoudness / 10) + voiceGain ** 2 * 10 ** ((VOICE_LUFS + lift) / 10)
  const master = fromDb(TARGET_LUFS - 10 * Math.log10(Math.max(power(1, 1), power(music, voice))))
  return {
    music: master * music,
    voice: master * voice * fromDb(lift),
    reverb: reverb === 0 ? 0 : fromDb(REVERB_MIN_DB + (reverb / 100) * (REVERB_MAX_DB - REVERB_MIN_DB)),
  }
}

/**
 * How far to lower the music at each moment of the voice recording, in dB (0 or below).
 * It goes only as far as needed to keep the voice in front.
 */
export function duckCurve(musicBandBlocks: Float32Array, presence: Float32Array, offset: number, settings: BalanceSettings): Float32Array<ArrayBuffer> {
  const share = settings.room / 100
  const allowed = settings.voiceBand + voiceLift(settings) - share * MAX_ROOM_LEAD_DB
  return Float32Array.from(presence, (singing, step) => {
    const block = Math.round((step * PRESENCE_STEP_SECONDS + offset - LOUDNESS_BLOCK_SECONDS / 2) / LOUDNESS_STEP_SECONDS)
    const power = musicBandBlocks[block] ?? 0
    if (share === 0 || singing === 0 || power === 0) return 0
    return -singing * Math.min(share * MAX_DUCK_DB, Math.max(0, toLufs(power) - allowed))
  })
}

/** Measures the music only where there is singing, so a loud chorus can't bury the voice. */
export function underVoice(musicBlocks: Float32Array, presence: Float32Array, offset: number, kept: Cut): number {
  const timeOf = (block: number) => block * LOUDNESS_STEP_SECONDS + LOUDNESS_BLOCK_SECONDS / 2
  const inSection = (block: number) => timeOf(block) >= kept.start && timeOf(block) <= kept.end
  const isSung = (block: number) => presence[Math.round((timeOf(block) - offset) / PRESENCE_STEP_SECONDS)] > 0.5
  const underVoice = musicBlocks.filter((_, block) => inSection(block) && isSung(block))
  return gatedLoudness(underVoice.length >= FEWEST_BLOCKS ? underVoice : musicBlocks.filter((_, block) => inSection(block)))
}
