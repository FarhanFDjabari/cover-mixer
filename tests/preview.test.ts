import { describe, expect, test } from 'vitest'
import { previewGains, type MixSettings } from '../src/audio/mixer'

const settings = (change: Partial<MixSettings> = {}): MixSettings => ({
  offset: 0, cut: null, listen: 'mix', hidden: null, musicVolume: 50, voiceVolume: 50, room: 50, reverb: 50, musicLoudness: -14, musicBand: -20, voiceBand: -24, ...change,
})

describe('previewGains', () => {
  test('hiding one track silences it and leaves the other as it was', () => {
    const both = previewGains(settings(), true)
    const voiceOnly = previewGains(settings({ hidden: 'instrumental' }), true)
    const musicOnly = previewGains(settings({ hidden: 'voice' }), true)
    expect([voiceOnly.music, voiceOnly.voice]).toEqual([0, both.voice])
    expect([musicOnly.music, musicOnly.voice]).toEqual([both.music, 0])
  })

  test('hides tracks in the raw version too', () => {
    const gains = previewGains(settings({ listen: 'raw', hidden: 'instrumental' }), true)
    expect(gains.rawMusic).toBe(0)
    expect(gains.rawVoice).toBeGreaterThan(0)
    expect(gains.after).toBe(0)
  })

  test('plays the raw files until a mix exists', () => {
    const gains = previewGains(settings(), false)
    expect(gains.after).toBe(0)
    expect(gains.rawVoice).toBeGreaterThan(0)
  })

  test('volumes work before a mix exists', () => {
    const normal = previewGains(settings(), false)
    expect(previewGains(settings({ voiceVolume: 100 }), false).rawVoice / normal.rawVoice).toBeCloseTo(10 ** (12 / 20))
    expect(previewGains(settings({ voiceVolume: 0 }), false).rawVoice).toBe(0)
    expect(previewGains(settings({ musicVolume: 25 }), false).rawMusic / normal.rawMusic).toBeCloseTo(0.5)
  })

  test('never pushes the raw instrumental past full volume', () => {
    const gains = previewGains(settings({ musicVolume: 100 }), false)
    expect(gains.rawMusic).toBeCloseTo(1)
    expect(gains.rawMusic / gains.rawVoice).toBeCloseTo(10 ** (12 / 20))
  })
})
