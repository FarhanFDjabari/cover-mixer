import type { EngineRequest, EngineReply } from './engine'
import { detectKey } from './key'
import { loudnessBlocks, measureLoudness, gatedLoudness, VOICE_BAND } from './loudness'
import { detectPitch, type PitchTrack } from './pitch'
import { tuneVoice } from './tune'
import { cleanVoice, polishVoice, singingPresence } from './voice'

let prepared: { voice: Float32Array; track: PitchTrack; sampleRate: number } | null = null

const reply = (message: EngineReply, transfer: Transferable[] = []) => self.postMessage(message, { transfer })

self.onmessage = ({ data }: MessageEvent<EngineRequest>) => {
  if (data.type === 'prepare') {
    const { sampleRate, music } = data
    if (measureLoudness(data.voice, sampleRate) === -Infinity) return reply({ type: 'silent' })
    reply({ type: 'stage', stage: 0 })
    const voice = cleanVoice(data.voice, sampleRate)
    reply({ type: 'stage', stage: 1 })
    prepared = { voice, track: detectPitch(voice, sampleRate), sampleRate }
    const detected = detectKey(music, sampleRate)
    return reply({ type: 'prepared', detected, blocks: loudnessBlocks(music, sampleRate), bandBlocks: loudnessBlocks(music, sampleRate, VOICE_BAND) })
  }
  if (!prepared) return
  const { voice, track, sampleRate } = prepared
  const tuned = new Float32Array(polishVoice(tuneVoice(voice, sampleRate, track, data.settings), sampleRate))
  reply({ type: 'tuned', voice: tuned, presence: singingPresence(tuned, sampleRate), voiceBand: gatedLoudness(loudnessBlocks(tuned, sampleRate, VOICE_BAND)) }, [tuned.buffer])
}
