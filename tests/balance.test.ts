import { describe, expect, test } from 'vitest'
import { duckCurve, mixGains, underVoice, type BalanceSettings } from '../src/audio/balance'
import { applyFilters } from '../src/audio/filters'
import { gatedLoudness, loudnessBlocks, VOICE_BAND } from '../src/audio/loudness'
import { cleanVoice, polishVoice, PRESENCE_STEP_SECONDS, singingPresence, VOICE_LUFS } from '../src/audio/voice'
import { join, SAMPLE_RATE, silence, sing } from './signals'

const db = (value: number) => 20 * Math.log10(value)
const base: BalanceSettings = { musicVolume: 50, voiceVolume: 50, room: 50, reverb: 50, musicLoudness: -14, musicBand: -20, voiceBand: -24 }

describe('mixGains', () => {
  const bandLead = (change: Partial<BalanceSettings>) => {
    const settings = { ...base, ...change }
    const gains = mixGains(settings)
    return settings.voiceBand + db(gains.voice) - (settings.musicBand + db(gains.music))
  }

  test('puts the voice above the music where words are heard', () => {
    expect(bandLead({ musicBand: -14 })).toBeGreaterThanOrEqual(4.9)
    expect(bandLead({ musicBand: -30 })).toBeGreaterThanOrEqual(4.9)
  })

  const total = (change: Partial<BalanceSettings>) => {
    const gains = mixGains({ ...base, ...change })
    return 10 * Math.log10(10 ** ((-14 + db(gains.music)) / 10) + 10 ** ((VOICE_LUFS + db(gains.voice)) / 10))
  }

  test('turns each track up by the same range against the other', () => {
    expect(bandLead({ voiceVolume: 100 }) - bandLead({})).toBeCloseTo(12)
    expect(bandLead({ musicVolume: 100 }) - bandLead({})).toBeCloseTo(-12)
  })

  test('turning one track down leaves the other as it was', () => {
    expect(mixGains({ ...base, musicVolume: 25 }).voice).toBeCloseTo(mixGains(base).voice)
    expect(mixGains({ ...base, voiceVolume: 25 }).music).toBeCloseTo(mixGains(base).music)
  })

  test('silences a track at zero', () => {
    expect(mixGains({ ...base, musicVolume: 0 }).music).toBe(0)
    expect(mixGains({ ...base, voiceVolume: 0 }).voice).toBe(0)
  })

  test('never gets louder than the automatic mix', () => {
    expect(total({})).toBeCloseTo(-14)
    expect(total({ musicVolume: 100, voiceVolume: 100 })).toBeCloseTo(-14)
    expect(total({ musicVolume: 100, voiceVolume: 0 })).toBeCloseTo(-14)
  })

  test('turns reverb fully off at zero', () => {
    expect(mixGains({ ...base, reverb: 0 }).reverb).toBe(0)
  })

  test('stays usable with a silent instrumental', () => {
    const gains = mixGains({ ...base, musicLoudness: -Infinity, musicBand: -Infinity })
    expect(Object.values(gains).every(Number.isFinite)).toBe(true)
  })
})

describe('underVoice', () => {
  const blocks = loudnessBlocks(join(sing(10, () => 220, 0.05), sing(10, () => 220, 0.5)), SAMPLE_RATE)
  const sung = new Float32Array(5 / PRESENCE_STEP_SECONDS).fill(1)
  const wholeSong = { start: 0, end: 20 }

  test('measures only the music that plays while singing', () => {
    expect(underVoice(blocks, sung, 13, wholeSong) - underVoice(blocks, sung, 2, wholeSong)).toBeCloseTo(20, 0)
  })

  test('uses the kept section when nobody sings in it', () => {
    expect(underVoice(blocks, new Float32Array(0), 0, { start: 0, end: 9 })).toBeCloseTo(underVoice(blocks, sung, 2, wholeSong), 0)
  })
})

test('singingPresence is high during phrases, low between them and ends at zero', () => {
  const presence = singingPresence(join(silence(2), sing(2, () => 220, 0.2), silence(2)), SAMPLE_RATE)
  const at = (seconds: number) => presence[Math.round(seconds / PRESENCE_STEP_SECONDS)]
  expect(at(1)).toBeLessThan(0.05)
  expect(at(3)).toBeGreaterThan(0.95)
  expect(at(5.8)).toBeLessThan(0.05)
  expect(presence[presence.length - 1]).toBe(0)
})

describe('a voice with quiet phrases over dense guitars', () => {
  const PHRASES = [0.02, 0.3, 0.05, 0.3, 0.02]
  const band = (signal: Float32Array) => applyFilters(signal, SAMPLE_RATE, VOICE_BAND)
  const rms = (signal: Float32Array) => Math.sqrt(signal.reduce((sum, value) => sum + value * value, 0) / signal.length)
  const voice = polishVoice(cleanVoice(join(...PHRASES.map((level) => join(sing(3, () => 200, level), silence(1)))), SAMPLE_RATE), SAMPLE_RATE)
  let seed = 1
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  // The guitars get four times louder halfway through.
  const music = band(Float32Array.from({ length: voice.length }, (_, n) => noise() * (n > voice.length / 2 ? 0.5 : 0.125)))
  const presence = singingPresence(voice, SAMPLE_RATE)
  const bandBlocks = loudnessBlocks(music, SAMPLE_RATE, VOICE_BAND)
  const range = { start: 0, end: voice.length / SAMPLE_RATE }

  const leads = (room: number) => {
    const settings: BalanceSettings = {
      ...base,
      room,
      musicLoudness: underVoice(loudnessBlocks(music, SAMPLE_RATE), presence, 0, range),
      musicBand: underVoice(bandBlocks, presence, 0, range),
      voiceBand: gatedLoudness(loudnessBlocks(voice, SAMPLE_RATE, VOICE_BAND)),
    }
    const gains = mixGains(settings)
    const duck = duckCurve(bandBlocks, presence, 0, settings)
    const [bandVoice, bandMusic] = [band(voice), band(music)]
    return PHRASES.map((_, phrase) => {
      const middle = phrase * 4 + 1.5
      const slice = [Math.round((middle - 0.7) * SAMPLE_RATE), Math.round((middle + 0.7) * SAMPLE_RATE)] as const
      return db(rms(bandVoice.slice(...slice)) * gains.voice) - db(rms(bandMusic.slice(...slice)) * gains.music) - duck[Math.round(middle / PRESENCE_STEP_SECONDS)]
    })
  }

  test('keeps every phrase above the music', () => {
    expect(Math.min(...leads(50))).toBeGreaterThan(4)
    expect(Math.min(...leads(100))).toBeGreaterThan(9)
  })

  test('leaves the music alone when lowering is off', () => {
    expect([...duckCurve(bandBlocks, presence, 0, { ...base, room: 0 })].every((value) => value === 0)).toBe(true)
  })

  test('brings the music back between phrases', () => {
    const duck = duckCurve(bandBlocks, presence, 0, { ...base, room: 100, musicBand: -14, voiceBand: -30 })
    expect(duck[duck.length - 1]).toBeCloseTo(0)
  })
})
