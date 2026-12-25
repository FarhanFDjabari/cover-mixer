import type { DetectedKey } from './key'
import type { TuneSettings } from './tune'

export type EngineRequest =
  | { type: 'prepare'; voice: Float32Array; music: Float32Array; sampleRate: number }
  | { type: 'tune'; settings: TuneSettings }

export interface TunedVoice {
  voice: Float32Array<ArrayBuffer>
  presence: Float32Array<ArrayBuffer>
  /** Loudness of the voice in the range where words are heard. */
  voiceBand: number
}

export interface PreparedMusic {
  detected: DetectedKey
  blocks: Float32Array<ArrayBuffer>
  bandBlocks: Float32Array<ArrayBuffer>
}

export type EngineReply =
  | { type: 'stage'; stage: number }
  | { type: 'silent' }
  | ({ type: 'prepared' } & PreparedMusic)
  | ({ type: 'tuned' } & TunedVoice)

export interface EngineEvents {
  onStage: (stage: number) => void
  onSilent: () => void
  onPrepared: (music: PreparedMusic) => void
  onTuned: (tuned: TunedVoice) => void
  onError: () => void
}

/** Runs the heavy audio work off the main thread. Tuning requests replaced by a newer one are skipped. */
export function createEngine(events: EngineEvents) {
  let worker: Worker | null = null
  let isTuning = false
  let waiting: TuneSettings | null = null

  function close() {
    worker?.terminate()
    worker = null
    isTuning = false
    waiting = null
  }

  function finishTuning(tuned: TunedVoice) {
    isTuning = false
    if (!waiting) return events.onTuned(tuned)
    const next = waiting
    waiting = null
    tune(next)
  }

  function prepare(voice: Float32Array, music: Float32Array, sampleRate: number) {
    close()
    worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' })
    worker.onerror = events.onError
    worker.onmessage = ({ data }: MessageEvent<EngineReply>) => {
      if (data.type === 'stage') events.onStage(data.stage)
      if (data.type === 'silent') events.onSilent()
      if (data.type === 'prepared') events.onPrepared(data)
      if (data.type === 'tuned') finishTuning(data)
    }
    worker.postMessage({ type: 'prepare', voice, music, sampleRate } satisfies EngineRequest)
  }

  function tune(settings: TuneSettings) {
    if (isTuning) {
      waiting = settings
      return
    }
    isTuning = true
    worker?.postMessage({ type: 'tune', settings } satisfies EngineRequest)
  }

  return { prepare, tune, close }
}
