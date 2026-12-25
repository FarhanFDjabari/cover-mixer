import { afterEach, expect, test, vi } from 'vitest'
import { createEngine, type EngineReply, type EngineRequest } from '../src/audio/engine'
import type { TuneSettings } from '../src/audio/tune'

afterEach(() => vi.unstubAllGlobals())

test('skips tuning requests that were replaced before they started', () => {
  const sent: EngineRequest[] = []
  let worker!: FakeWorker
  class FakeWorker {
    onmessage: (event: { data: EngineReply }) => void = () => {}
    constructor() {
      worker = this
    }
    postMessage(request: EngineRequest) {
      sent.push(request)
    }
    terminate() {}
  }
  vi.stubGlobal('Worker', FakeWorker)
  const onTuned = vi.fn()
  const engine = createEngine({ onStage: vi.fn(), onSilent: vi.fn(), onPrepared: vi.fn(), onError: vi.fn(), onTuned })
  const settings = (amount: number): TuneSettings => ({ key: { root: 0, mode: 'any' }, referenceCents: 0, amount, parts: null, transpose: 0 })
  const amounts = () => sent.flatMap((request) => (request.type === 'tune' ? [request.settings.amount] : []))
  const finish = () => worker.onmessage({ data: { type: 'tuned', voice: new Float32Array(1), presence: new Float32Array(1), voiceBand: -20 } })

  engine.prepare(new Float32Array(1), new Float32Array(1), 44100)
  engine.tune(settings(0.1))
  engine.tune(settings(0.2))
  engine.tune(settings(0.3))
  expect(amounts()).toEqual([0.1])

  finish()
  expect(amounts()).toEqual([0.1, 0.3])
  expect(onTuned).not.toHaveBeenCalled()

  finish()
  expect(onTuned).toHaveBeenCalledOnce()
})
