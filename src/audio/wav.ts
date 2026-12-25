const HEADER_BYTES = 44
const BYTES_PER_SAMPLE = 2
const PCM_MAX = 32767

export function encodeWav(channels: readonly Float32Array[], sampleRate: number): ArrayBuffer {
  const frameBytes = channels.length * BYTES_PER_SAMPLE
  const dataBytes = channels[0].length * frameBytes
  const buffer = new ArrayBuffer(HEADER_BYTES + dataBytes)
  const view = new DataView(buffer)
  const text = (at: number, value: string) => [...value].forEach((letter, n) => view.setUint8(at + n, letter.charCodeAt(0)))

  text(0, 'RIFF')
  view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels.length, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * frameBytes, true)
  view.setUint16(32, frameBytes, true)
  view.setUint16(34, BYTES_PER_SAMPLE * 8, true)
  text(36, 'data')
  view.setUint32(40, dataBytes, true)

  let at = HEADER_BYTES
  for (let n = 0; n < channels[0].length; n++) {
    for (const channel of channels) {
      view.setInt16(at, Math.round(Math.max(-1, Math.min(1, channel[n])) * PCM_MAX), true)
      at += BYTES_PER_SAMPLE
    }
  }
  return buffer
}
