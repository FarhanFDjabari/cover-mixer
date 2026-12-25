import type { Recorded } from '../take'
import recorderUrl from './recorder.worklet.ts?worker&url'

export interface Microphone {
  /**
   * Best guess of the time between a sound being played and its recording arriving, in seconds.
   * Ask at the end of a take: the browser's numbers can be wrong while the audio device wakes up.
   */
  delay: () => number
  stop: () => Recorded
}

/** Browser voice filters are meant for calls and damage singing, so they are all off. */
const SINGING: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }

let isLoaded = false

export async function openMicrophone(context: AudioContext, onPeak: (peak: number) => void): Promise<Microphone> {
  if (!navigator.mediaDevices) throw new DOMException('Recording needs a secure page', 'SecurityError')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: SINGING })
  try {
    if (!isLoaded) await context.audioWorklet.addModule(recorderUrl)
    isLoaded = true
    await context.resume()

    const chunks: Float32Array[] = []
    let firstFrame = 0
    const source = context.createMediaStreamSource(stream)
    const recorder = new AudioWorkletNode(context, 'recorder')
    recorder.port.onmessage = ({ data }: MessageEvent<{ frame: number; samples: Float32Array }>) => {
      if (chunks.length === 0) firstFrame = data.frame
      chunks.push(data.samples)
      onPeak(data.samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0))
    }
    // The recorder outputs silence. It is connected only so that the browser keeps it running.
    source.connect(recorder).connect(context.destination)

    const settings = stream.getAudioTracks()[0].getSettings() as MediaTrackSettings & { latency?: number }
    return {
      delay: () => (context.outputLatency || 0) + (context.baseLatency || 0) + (settings.latency ?? 0),
      stop() {
        recorder.port.onmessage = null
        source.disconnect()
        recorder.disconnect()
        stream.getTracks().forEach((track) => track.stop())
        return { chunks, firstFrame }
      },
    }
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop())
    throw error
  }
}

export function microphoneProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError') return 'Allow the microphone for this page in your browser, then press Record again.'
  if (name === 'NotFoundError') return "We couldn't find a microphone. Plug one in, then press Record again."
  if (name === 'NotReadableError') return 'Another app is using your microphone. Close it, then press Record again.'
  if (name === 'SecurityError') return 'Recording works only on a secure page, with an address that starts with https.'
  return "Recording couldn't start in this browser. Try Chrome or Safari."
}
