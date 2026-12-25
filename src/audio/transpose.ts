import SignalsmithStretch from 'signalsmith-stretch'

/** The stretcher eases in while it fills up, so give it silence to do that in. */
const LEAD_SECONDS = 0.5

/** Moves a whole song up or down in pitch without changing its speed. */
export async function transposeSong(song: AudioBuffer, semitones: number): Promise<AudioBuffer> {
  if (semitones === 0) return song
  const { length, sampleRate, numberOfChannels } = song
  const lead = Math.round(LEAD_SECONDS * sampleRate)
  const context = new OfflineAudioContext(numberOfChannels, lead + length, sampleRate)
  const stretch = await SignalsmithStretch(context, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [numberOfChannels] })
  const channels = Array.from({ length: numberOfChannels }, (_, side) => {
    const padded = new Float32Array(lead + length)
    padded.set(song.getChannelData(side), lead)
    return padded
  })
  await stretch.addBuffers(channels)
  await stretch.schedule({ output: 0, active: true, input: 0, rate: 1, semitones })
  stretch.connect(context.destination)
  const moved = await context.startRendering()

  const result = new AudioBuffer({ length, sampleRate, numberOfChannels })
  for (let side = 0; side < numberOfChannels; side++) result.copyToChannel(moved.getChannelData(side).subarray(lead), side)
  return result
}
