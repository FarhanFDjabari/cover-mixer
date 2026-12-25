import { fadePoints, keptRange, type Cut } from '../cut'
import { duckCurve, mixGains, volumeGain, type BalanceSettings } from './balance'
import { PRESENCE_STEP_SECONDS } from './voice'
import { encodeWav } from './wav'

export interface MixBuffers {
  music: AudioBuffer
  rawVoice: AudioBuffer | null
  /** The processed voice, once a mix exists. */
  voice: AudioBuffer | null
  /** How much singing there is over time, and the music it competes with, for lowering the music. */
  presence: Float32Array | null
  musicBandBlocks: Float32Array | null
}

export interface MixSettings extends BalanceSettings {
  /** Seconds between the start of the song and the start of the voice recording. */
  offset: number
  cut: Cut | null
  listen: 'raw' | 'mix'
  /** A track silenced while listening. Exports always contain both. */
  hidden: 'instrumental' | 'voice' | null
}

const REVERB_SECONDS = 1.8
const REVERB_PREDELAY = 0.02
const LIMIT_KNEE = 0.7
const LIMIT_CEILING = 0.89
const LIMIT_INPUT_RANGE = 4
const LIMIT_POINTS = 8193
const RAMP_SECONDS = 0.02
const RAW_GAIN = 0.7
// Lowering is shared between overall volume and a dip in the range where words are heard.
const DUCK_SHARE = 0.6
const DIP_SHARE = 0.6

/** Passes normal levels untouched and rounds off peaks before they can clip. */
export function limiterCurve(): Float32Array<ArrayBuffer> {
  const room = LIMIT_CEILING - LIMIT_KNEE
  return Float32Array.from({ length: LIMIT_POINTS }, (_, n) => {
    const input = ((n / (LIMIT_POINTS - 1)) * 2 - 1) * LIMIT_INPUT_RANGE
    const size = Math.abs(input)
    return size <= LIMIT_KNEE ? input : Math.sign(input) * (LIMIT_KNEE + room * Math.tanh((size - LIMIT_KNEE) / room))
  })
}

/** Volume of every path through the mixer. */
export function previewGains(settings: MixSettings, hasMix: boolean) {
  const { music, voice, reverb } = mixGains(settings)
  const showMix = settings.listen === 'mix' && hasMix
  const musicOn = settings.hidden === 'instrumental' ? 0 : 1
  const voiceOn = settings.hidden === 'voice' ? 0 : 1
  const rawMusic = RAW_GAIN * volumeGain(settings.musicVolume)
  const rawVoice = RAW_GAIN * volumeGain(settings.voiceVolume)
  // A finished instrumental has no headroom, so past full volume the voice goes down instead.
  const excess = Math.max(1, rawMusic)
  return {
    rawMusic: showMix ? 0 : (rawMusic / excess) * musicOn,
    rawVoice: showMix ? 0 : (rawVoice / excess) * voiceOn,
    after: showMix ? 1 : 0,
    music: music * musicOn,
    voice: voice * voiceOn,
    reverb,
  }
}

function createRoom(context: BaseAudioContext) {
  const { sampleRate } = context
  const start = Math.round(REVERB_PREDELAY * sampleRate)
  const room = context.createBuffer(2, start + Math.round(REVERB_SECONDS * sampleRate), sampleRate)
  for (let side = 0; side < 2; side++) {
    const data = room.getChannelData(side)
    let smooth = 0
    for (let n = start; n < data.length; n++) {
      const age = (n - start) / (data.length - start)
      // The tail gets darker as it fades, as in a real room.
      smooth += (Math.random() * 2 - 1 - smooth) * (0.7 - 0.55 * age)
      data[n] = smooth * Math.exp(-6.9 * age)
    }
  }
  return room
}

function buildGraph(context: BaseAudioContext, buffers: MixBuffers, settings: MixSettings) {
  const node = {
    rawMusic: context.createGain(),
    rawVoice: context.createGain(),
    after: context.createGain(),
    music: context.createGain(),
    voice: context.createGain(),
    reverb: context.createGain(),
    fade: context.createGain(),
  }
  node.fade.connect(context.destination)
  const rawScale = new GainNode(context, { gain: 1 / LIMIT_INPUT_RANGE })
  node.rawMusic.connect(rawScale)
  node.rawVoice.connect(rawScale)
  rawScale.connect(new WaveShaperNode(context, { curve: limiterCurve() })).connect(node.fade)

  const duck = context.createGain()
  const space = new BiquadFilterNode(context, { type: 'peaking', frequency: 1600, Q: 0.4, gain: 0 })
  space.gain.automationRate = 'k-rate'
  const sendFilter = new BiquadFilterNode(context, { type: 'highpass', frequency: 250 })
  const room = new ConvolverNode(context, { buffer: createRoom(context) })
  const scale = new GainNode(context, { gain: 1 / LIMIT_INPUT_RANGE })
  const limiter = new WaveShaperNode(context, { curve: limiterCurve(), oversample: '4x' })
  node.music.connect(duck).connect(space).connect(scale)
  node.voice.connect(scale)
  node.voice.connect(sendFilter).connect(room).connect(node.reverb).connect(scale)
  scale.connect(limiter).connect(node.after).connect(node.fade)

  const values = (next: MixSettings) => {
    const gains = previewGains(next, buffers.voice !== null)
    return [
      [node.rawMusic, gains.rawMusic],
      [node.rawVoice, gains.rawVoice],
      [node.after, gains.after],
      [node.music, gains.music],
      [node.voice, gains.voice],
      [node.reverb, gains.reverb],
    ] as const
  }
  for (const [target, value] of values(settings)) target.gain.value = value

  const sources: AudioScheduledSourceNode[] = []
  const play = (buffer: AudioBuffer, targets: readonly AudioNode[], when: number, from: number) => {
    if (from >= buffer.duration) return
    const source = new AudioBufferSourceNode(context, { buffer })
    targets.forEach((target) => source.connect(target))
    source.start(when + Math.max(0, -from), Math.max(0, from))
    sources.push(source)
  }

  let startedAt = 0
  let lowering: ConstantSourceNode[] = []

  /** Plays the lowering as control signals, replacing the previous ones when a slider moves. */
  const lowerMusic = (next: MixSettings, when: number) => {
    lowering.forEach((source) => source.stop(when))
    lowering = []
    if (next.hidden === 'voice' || next.voiceVolume === 0 || !buffers.presence || !buffers.musicBandBlocks) return
    const from = when - startedAt - next.offset
    const first = Math.max(0, Math.floor(from / PRESENCE_STEP_SECONDS))
    const curve = duckCurve(buffers.musicBandBlocks, buffers.presence, next.offset, next).slice(first)
    if (curve.length < 2) return
    const startsAt = when + Math.max(0, first * PRESENCE_STEP_SECONDS - from)
    const follow = (values: Float32Array<ArrayBuffer>, target: AudioParam) => {
      const source = new ConstantSourceNode(context, { offset: 0 })
      source.offset.setValueCurveAtTime(values, startsAt, (values.length - 1) * PRESENCE_STEP_SECONDS)
      source.connect(target)
      source.start(when)
      lowering.push(source)
    }
    follow(curve.map((lowered) => 10 ** ((lowered * DUCK_SHARE) / 20) - 1), duck.gain)
    follow(curve.map((lowered) => lowered * DIP_SHARE), space.gain)
  }

  return {
    start(when: number, position: number) {
      const [first, ...rest] = fadePoints(settings.cut, position, buffers.music.duration)
      node.fade.gain.setValueAtTime(first.gain, when)
      for (const { time, gain } of rest) node.fade.gain.linearRampToValueAtTime(gain, when + time - position)
      startedAt = when - position
      lowerMusic(settings, when)
      play(buffers.music, [node.rawMusic, node.music], when, position)
      if (buffers.rawVoice) play(buffers.rawVoice, [node.rawVoice], when, position - settings.offset)
      if (buffers.voice) play(buffers.voice, [node.voice], when, position - settings.offset)
    },
    update(next: MixSettings) {
      lowerMusic(next, context.currentTime + RAMP_SECONDS)
      for (const [target, value] of values(next)) target.gain.setTargetAtTime(value, context.currentTime, RAMP_SECONDS)
    },
    stop() {
      for (const source of [...sources, ...lowering]) source.stop()
      node.fade.disconnect()
    },
  }
}

export function createPlayer(context: AudioContext) {
  let graph: ReturnType<typeof buildGraph> | null = null
  let startedAt = 0

  function stop() {
    graph?.stop()
    graph = null
  }

  return {
    stop,
    play(buffers: MixBuffers, settings: MixSettings, position: number) {
      stop()
      void context.resume()
      const when = context.currentTime + 0.05
      graph = buildGraph(context, buffers, settings)
      graph.start(when, position)
      startedAt = when - position
    },
    update: (settings: MixSettings) => graph?.update(settings),
    /** Current position in the song, in seconds. It is negative during a lead-in. */
    position: () => context.currentTime - startedAt,
    /** Audio clock time of the song's 0:00. */
    songStart: () => startedAt,
  }
}

export async function exportMix(buffers: MixBuffers, settings: MixSettings): Promise<Blob> {
  const { duration, sampleRate } = buffers.music
  const { start, end } = keptRange(settings.cut, duration)
  const context = new OfflineAudioContext(2, Math.round((end - start) * sampleRate), sampleRate)
  buildGraph(context, buffers, { ...settings, listen: 'mix', hidden: null }).start(0, start)
  const mixed = await context.startRendering()
  return new Blob([encodeWav([mixed.getChannelData(0), mixed.getChannelData(1)], sampleRate)], { type: 'audio/wav' })
}
