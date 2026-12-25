export interface Track {
  name: string
  buffer: AudioBuffer
  peaks: readonly number[]
  /** The file it came from, if any. */
  file?: File
}

const PEAK_COUNT = 1200

export function toMono(buffer: AudioBuffer): Float32Array<ArrayBuffer> {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, n) => buffer.getChannelData(n))
  if (channels.length === 1) return Float32Array.from(channels[0])
  return Float32Array.from({ length: buffer.length }, (_, n) => channels.reduce((sum, channel) => sum + channel[n], 0) / channels.length)
}

export function findPeaks(signal: Float32Array, count = PEAK_COUNT): number[] {
  const size = signal.length / count
  const peaks = Array.from({ length: count }, (_, index) => {
    let peak = 0
    for (let n = Math.floor(index * size); n < Math.floor((index + 1) * size); n++) peak = Math.max(peak, Math.abs(signal[n]))
    return peak
  })
  const highest = Math.max(...peaks)
  return highest > 0 ? peaks.map((peak) => peak / highest) : peaks
}

export async function loadTrack(context: BaseAudioContext, file: File): Promise<Track> {
  const buffer = await context.decodeAudioData(await file.arrayBuffer())
  return { name: file.name, buffer, peaks: findPeaks(toMono(buffer)), file }
}

export function trackFromSamples(name: string, samples: Float32Array<ArrayBuffer>, sampleRate: number): Track {
  const buffer = new AudioBuffer({ length: samples.length, sampleRate, numberOfChannels: 1 })
  buffer.copyToChannel(samples, 0)
  return { name, buffer, peaks: findPeaks(samples) }
}
