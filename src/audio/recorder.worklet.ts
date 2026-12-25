declare const currentFrame: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void

const CHUNK_FRAMES = 2048

/** Passes microphone samples to the page, along with the audio clock so they can be lined up with the song. */
class Recorder extends AudioWorkletProcessor {
  private chunk = new Float32Array(CHUNK_FRAMES)
  private filled = 0
  private startFrame = 0

  process([input]: Float32Array[][], [output]: Float32Array[][]) {
    const frames = output[0].length
    if (this.filled === 0) this.startFrame = currentFrame
    for (let n = 0; n < frames; n++) {
      let sum = 0
      for (const channel of input) sum += channel[n]
      this.chunk[this.filled + n] = input.length ? sum / input.length : 0
    }
    this.filled += frames
    if (this.filled >= CHUNK_FRAMES) {
      this.port.postMessage({ frame: this.startFrame, samples: this.chunk }, [this.chunk.buffer])
      this.chunk = new Float32Array(CHUNK_FRAMES)
      this.filled = 0
    }
    return true
  }
}

registerProcessor('recorder', Recorder)
