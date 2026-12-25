import type { PreparedMusic, TunedVoice } from './audio/engine'
import type { Key } from './audio/key'
import type { Track } from './audio/load'
import type { MixSettings } from './audio/mixer'
import type { Part } from './audio/tune'
import type { Cut } from './cut'

export type Lane = 'instrumental' | 'voice'

/** A recording in progress. */
export interface Take {
  /** Where in the song it starts, in seconds. */
  from: number
  /** Seconds sung so far. It is negative during the lead-in. */
  sung: number
  peaks: readonly number[]
  /** Mix again afterwards, because there was a mix before. */
  remix: boolean
}

export interface State {
  view: 'setup' | 'recording' | 'mixing' | 'done'
  instrumental: Track | null
  voice: Track | null
  /** The instrumental at the chosen pitch. */
  music: AudioBuffer | null
  /** Semitones `music` is moved by. It trails `shift` while a change is processing. */
  musicShift: number
  /** Semitones the song should be moved by. */
  shift: number
  moveVoice: boolean
  mixedVoice: AudioBuffer | null
  tuned: TunedVoice | null
  analysis: PreparedMusic | null
  /** The key of the original recording, before moving the song. */
  key: Key
  /** True once the key was picked by hand, so detection leaves it alone. */
  keyChosen: boolean
  offset: number
  /** True when the voice was recorded here and not loaded from a file. */
  isRecorded: boolean
  /** What the nudge buttons taught us about this device's recording delay, in seconds. */
  micDelay: number
  take: Take | null
  /** The voice before the last take, for undo. */
  previous: Pick<State, 'voice' | 'offset' | 'parts' | 'isRecorded'> | null
  cut: Cut | null
  stage: number
  merge: number
  playing: boolean
  position: number
  musicVolume: number
  voiceVolume: number
  room: number
  tuning: number
  reverb: number
  scope: 'song' | 'parts'
  parts: readonly Part[]
  drawnPart: Part | null
  listen: MixSettings['listen']
  /** The track silenced while listening. */
  hidden: Lane | null
  /** True while the sound or the file is being prepared, so an outdated song can't be saved. */
  busy: boolean
  note: string
}

export const INITIAL: State = {
  view: 'setup',
  instrumental: null,
  voice: null,
  music: null,
  musicShift: 0,
  shift: 0,
  moveVoice: false,
  mixedVoice: null,
  tuned: null,
  analysis: null,
  key: { root: 0, mode: 'any' },
  keyChosen: false,
  offset: 0,
  isRecorded: false,
  micDelay: 0,
  take: null,
  previous: null,
  cut: null,
  stage: 0,
  merge: 0,
  playing: false,
  position: 0,
  musicVolume: 50,
  voiceVolume: 50,
  room: 50,
  tuning: 50,
  reverb: 50,
  scope: 'song',
  parts: [],
  drawnPart: null,
  listen: 'mix',
  hidden: null,
  busy: false,
  note: '',
}

const REMEMBERED = [
  'shift', 'moveVoice', 'key', 'keyChosen', 'offset', 'isRecorded', 'micDelay', 'cut', 'musicVolume', 'voiceVolume', 'room', 'tuning', 'reverb', 'scope', 'parts',
] as const satisfies readonly (keyof State)[]

/** The settings worth keeping between visits. */
export type Settings = Pick<State, (typeof REMEMBERED)[number]>

export const settingsOf = (state: State) => Object.fromEntries(REMEMBERED.map((name) => [name, state[name]])) as unknown as Settings
export const settingsChanged = (before: State, after: State) => REMEMBERED.some((name) => before[name] !== after[name])
