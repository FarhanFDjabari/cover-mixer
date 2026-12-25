declare module 'signalsmith-stretch' {
  interface StretchNode extends AudioWorkletNode {
    addBuffers(channels: Float32Array[]): Promise<number>
    schedule(change: { output?: number; active?: boolean; input?: number; rate?: number; semitones?: number }): Promise<unknown>
  }
  export default function SignalsmithStretch(context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>
}
