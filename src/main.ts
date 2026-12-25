import { underVoice, volumeGain } from './audio/balance'
import { createEngine } from './audio/engine'
import type { Key, Mode } from './audio/key'
import { loadTrack, toMono, trackFromSamples } from './audio/load'
import { createPlayer, exportMix, type MixBuffers, type MixSettings } from './audio/mixer'
import { microphoneProblem, openMicrophone, type Microphone } from './audio/recorder'
import { transposeSong } from './audio/transpose'
import type { Part } from './audio/tune'
import { encodeWav } from './audio/wav'
import { fitToVoice, keptRange, moveEdge, type Cut } from './cut'
import { addPart, SHORTEST_PART } from './parts'
import { INITIAL, settingsChanged, settingsOf, type Lane, type Settings, type State } from './state'
import { restore, store } from './store'
import { cutTake, insertTake } from './take'
import { drawScene } from './waveform'

const SAMPLE_RATE = 44100
const LANES: readonly Lane[] = ['instrumental', 'voice']
const SLIDERS = [
  ['music-volume', 'musicVolume'],
  ['voice-volume', 'voiceVolume'],
  ['room', 'room'],
  ['tuning', 'tuning'],
  ['reverb', 'reverb'],
] as const
const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
const STAGES = ['Cleaning up your voice', 'Listening to the notes', 'Tuning and blending']
const MERGE_MS = 600
const NUDGE_SECONDS = 0.05
const NEW_PART_SECONDS = 5
const RETUNE_DELAY_MS = 200
const SHIFT_DELAY_MS = 400
const MAX_SHIFT = 7
const DRAG_THRESHOLD_PX = 6
const EDGE_REACH_PX = 16
const LEAD_IN_SECONDS = 3
const SHORTEST_TAKE_SECONDS = 0.3
const LATE_AUDIO_SECONDS = 0.15
const MAX_MIC_DELAY = 0.5
const SILENT_PEAK = 0.002
const CLIPPED_PEAK = 0.99
const REMEMBER_DELAY_MS = 500
const PLAY_ICON = 'M7 4l13 8-13 8z'
const PAUSE_ICON = 'M6 4h4v16H6zM14 4h4v16h-4z'

const el = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const canvas = el<HTMLCanvasElement>('#wave')
const position = el<HTMLInputElement>('#position')
const mixButton = el<HTMLButtonElement>('#mix')
const downloadButton = el<HTMLButtonElement>('#download')
const keySelect = el<HTMLSelectElement>('#key')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const palette = getComputedStyle(document.documentElement)
const color = (name: string) => palette.getPropertyValue(`--${name}`).trim()

const context = new AudioContext({ sampleRate: SAMPLE_RATE })
const player = createPlayer(context)

let state = INITIAL

function setState(change: Partial<State>) {
  const before = state
  state = { ...state, ...change }
  remember(before)
  render()
}

// --- Keeping the project between visits ---

let rememberTimer = 0

const cannotRemember = (error: unknown) => console.error('The project could not be kept in this browser', error)

function remember(before: State) {
  const { instrumental, voice } = state
  if (instrumental !== before.instrumental) store('instrumental', instrumental?.file).catch(cannotRemember)
  if (voice !== before.voice) {
    store('voice', voice ? { name: voice.name, samples: toMono(voice.buffer) } : undefined).catch((error: unknown) => {
      cannotRemember(error)
      setState({ note: "Your voice couldn't be kept in this browser. Download your song before you close the page." })
    })
  }
  if (!settingsChanged(before, state)) return
  clearTimeout(rememberTimer)
  rememberTimer = window.setTimeout(() => void store<Settings, 'settings'>('settings', settingsOf(state)).catch(cannotRemember), REMEMBER_DELAY_MS)
}

async function openLastProject() {
  try {
    const { instrumental, voice, settings } = await restore<Settings>()
    if (!instrumental && !voice) return settings && setState({ micDelay: settings.micDelay })
    setState({ note: 'Opening your last project…' })
    const track = instrumental ? await loadTrack(context, instrumental) : null
    if (state.instrumental || state.voice) return
    setState({
      ...settings,
      instrumental: track,
      music: track?.buffer ?? null,
      voice: voice ? trackFromSamples(voice.name, voice.samples, SAMPLE_RATE) : null,
      position: settings?.cut?.start ?? 0,
      note: '',
    })
    if (state.shift !== 0) shiftSong(0)
  } catch (error) {
    console.error(error)
    setState({ note: "Your last project couldn't be opened. Add your files again." })
  }
}

const songLength = () => state.instrumental?.buffer.duration ?? 0
const kept = () => keptRange(state.cut, songLength())
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const keyId = ({ root, mode }: Key) => `${root}-${mode}`
const moveKey = ({ root, mode }: Key, semitones: number): Key => (mode === 'any' ? { root, mode } : { root: (root + semitones + 12) % 12, mode })
const keyName = ({ root, mode }: Key) => (mode === 'any' ? 'Any note' : `${NOTES[root]} ${mode}`)
const shiftName = (shift: number) => `${shift > 0 ? '+' : '−'}${Math.abs(shift)}`

// --- Rendering ---

function setRange(input: HTMLInputElement, value: number, max: number) {
  input.value = String(value)
  input.style.setProperty('--fill', `${(value / max) * 100}%`)
}

function draw() {
  const { instrumental, voice } = state
  const mixed = state.view === 'done' && state.listen === 'mix'
  const length = songLength() || voice?.buffer.duration || 1
  const showParts = state.scope === 'parts' && state.tuning > 0
  const parts = showParts ? [...state.parts, ...(state.drawnPart ? [state.drawnPart] : [])] : []
  drawScene(canvas, {
    music: instrumental && { peaks: instrumental.peaks, duration: instrumental.buffer.duration, offset: 0, gain: state.hidden === 'instrumental' ? 0 : volumeGain(state.musicVolume), color: color('music') },
    voice: voice && {
      peaks: voice.peaks,
      duration: voice.buffer.duration,
      offset: state.offset,
      gain: state.hidden === 'voice' ? 0 : (mixed ? 1 : 0.8) * volumeGain(state.voiceVolume),
      color: color('voice'),
    },
    take: state.take && {
      peaks: state.take.peaks,
      duration: Math.max(0.01, state.take.sung),
      offset: state.take.from,
      gain: 3,
      color: color('voice'),
    },
    parts: parts.map(({ start, end }) => ({ start: (start + state.offset) / length, end: (end + state.offset) / length })),
    partColor: color('voice'),
    cut: { start: kept().start / length, end: state.instrumental ? kept().end / length : 1 },
    groundColor: color('ground'),
    songDuration: length,
    position: state.position / length,
    playheadColor: color('ink'),
    merge: state.merge,
  })
}

let shownParts: { parts: readonly Part[]; offset: number } | null = null

function renderParts() {
  if (shownParts?.parts === state.parts && shownParts.offset === state.offset) return
  shownParts = { parts: state.parts, offset: state.offset }
  el('#parts').replaceChildren(
    ...state.parts.map((part) => {
      const range = `${clock(Math.max(0, part.start + state.offset))} to ${clock(Math.max(0, part.end + state.offset))}`
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = `${range}  ×`
      button.setAttribute('aria-label', `Remove part ${range}`)
      button.addEventListener('click', () => {
        setState({ parts: state.parts.filter((other) => other !== part) })
        retune()
      })
      const item = document.createElement('li')
      item.append(button)
      return item
    }),
  )
}

function renderRecording() {
  const { take } = state
  const from = state.position < kept().end ? state.position : kept().start
  el<HTMLButtonElement>('#record').disabled = state.busy
  el('#record span').textContent = `Record from ${clock(from)}`
  el<HTMLButtonElement>('#record-first').disabled = !state.instrumental || state.busy
  el('#record-first span').textContent = state.instrumental ? 'Sing along to the music' : 'Add the instrumental first'
  el('#take-hint').textContent = state.voice ? 'Move the playhead to a line you want to redo.' : 'Use headphones, so only your voice is recorded.'
  if (!take) return
  const wait = Math.ceil(-take.sung)
  const status = wait > 0 ? `Sing in ${wait}` : `Recording, ${clock(take.sung)}`
  el('#recording-status').textContent = state.busy ? 'Saving' : status
  el('#recording').classList.toggle('live', wait <= 0 && !state.busy)
  el<HTMLButtonElement>('#stop').disabled = state.busy
}

function render() {
  const loaded = Boolean(state.instrumental && state.voice)
  const { classList } = document.body
  document.body.dataset.view = state.view
  classList.toggle('loaded', loaded)
  classList.toggle('has-music', state.instrumental !== null)
  classList.toggle('moved', state.shift !== 0)
  classList.toggle('blank', !state.instrumental && !state.voice)
  classList.toggle('cut', state.cut !== null)
  classList.toggle('tuning', state.tuning > 0)
  classList.toggle('parts', state.scope === 'parts' && state.tuning > 0)
  classList.toggle('has-undo', state.previous !== null)
  canvas.classList.toggle('ready', loaded)

  for (const lane of LANES) {
    const box = el(`[data-lane='${lane}']`)
    box.classList.toggle('filled', state[lane] !== null || (lane === 'voice' && state.take !== null))
    box.querySelector('.name')!.textContent = state[lane]?.name ?? 'New take'
    const isHidden = state.hidden === lane
    box.classList.toggle('hidden-track', isHidden)
    const hideButton = el(`[data-hide='${lane}']`)
    hideButton.textContent = isHidden ? 'Show' : 'Hide'
    hideButton.setAttribute('aria-label', `${isHidden ? 'Show' : 'Hide'} ${lane === 'voice' ? 'your voice' : 'the instrumental'}`)
  }

  mixButton.disabled = !loaded || state.busy
  el<HTMLButtonElement>('#save-music').disabled = state.busy
  el<HTMLButtonElement>('#pitch-down').disabled = state.shift <= -MAX_SHIFT
  el<HTMLButtonElement>('#pitch-up').disabled = state.shift >= MAX_SHIFT
  el('#pitch-value').textContent = state.shift === 0 ? 'Original' : `${shiftName(state.shift)} ${Math.abs(state.shift) === 1 ? 'semitone' : 'semitones'}`
  el<HTMLInputElement>('#with-voice').checked = state.moveVoice
  downloadButton.disabled = state.busy
  mixButton.textContent = loaded ? 'Mix my song' : state.instrumental ? 'Record or add your voice to start' : 'Add the instrumental to start'
  el('#timing-hint').textContent = state.view === 'done' ? 'Nudge it if it sounds early or late.' : 'Drag its wave, or nudge it.'
  el('#offset').textContent = `${state.offset > 0 ? '+' : ''}${state.offset.toFixed(2)} s`

  const { start, end } = kept()
  el('#cut-hint').textContent = state.cut ? `Keeping ${clock(start)} to ${clock(end)}, ${clock(end - start)} long.` : 'Drag the edges of the wave, or cut at the playhead.'

  el('#play').setAttribute('aria-label', state.playing ? 'Pause' : 'Play')
  el('#play-icon').setAttribute('d', state.playing ? PAUSE_ICON : PLAY_ICON)
  const length = songLength()
  setRange(position, length ? state.position / length : 0, 1)
  position.setAttribute('aria-valuetext', clock(state.position))
  el('#time').textContent = `${clock(state.position)} / ${clock(end)}`
  el<HTMLInputElement>(`[name='listen'][value='${state.listen}']`).checked = true
  el<HTMLInputElement>(`[name='scope'][value='${state.scope}']`).checked = true

  for (const [id, name] of SLIDERS) setRange(el<HTMLInputElement>(`#${id}`), state[name], 100)
  keySelect.value = keyId(moveKey(state.key, state.shift))
  const detected = state.analysis?.detected.key
  const matches = detected && keyId(detected) === keyId(state.key)
  el('#parts-hint').textContent = state.view === 'done' ? 'Drag across the wave to mark a part.' : 'Move the playhead to where a part starts, then add it.'
  const undetected = state.keyChosen ? '' : "We'll detect this when you mix."
  el('#key-hint').textContent = matches ? 'We detected this. Change it if the tuning sounds wrong.' : detected ? `We detected ${keyName(moveKey(detected, state.shift))}.` : undetected
  renderParts()
  renderRecording()

  const progress = el('#progress')
  const done = (state.stage + 1) / (STAGES.length + 1)
  progress.style.setProperty('--done', String(done))
  progress.setAttribute('aria-valuenow', String(Math.round(done * 100)))
  const label = progress.querySelector('span')!
  if (label.textContent !== STAGES[state.stage]) label.textContent = STAGES[state.stage]

  el('#note').textContent = state.note
  draw()
}

// --- Playback ---

let playFrame = 0

const buffers = (): MixBuffers => ({
  music: state.music!,
  rawVoice: state.voice?.buffer ?? null,
  voice: state.view === 'done' ? state.mixedVoice : null,
  presence: state.tuned?.presence ?? null,
  musicBandBlocks: state.analysis?.bandBlocks ?? null,
})
const mixSettings = (): MixSettings => {
  const { analysis, tuned } = state
  const measure = (blocks: Float32Array | undefined) => (blocks && tuned ? underVoice(blocks, tuned.presence, state.offset, kept()) : -Infinity)
  return {
    offset: state.offset,
    cut: state.cut,
    musicVolume: state.musicVolume,
    voiceVolume: state.voiceVolume,
    room: state.room,
    reverb: state.reverb,
    musicLoudness: measure(analysis?.blocks),
    musicBand: measure(analysis?.bandBlocks),
    voiceBand: tuned?.voiceBand ?? -Infinity,
    listen: state.listen,
    hidden: state.hidden,
  }
}

function followPlayback() {
  cancelAnimationFrame(playFrame)
  const tick = () => {
    if (player.position() >= kept().end) return stopPlayback(kept().start)
    setState({ position: Math.max(0, player.position()) })
    playFrame = requestAnimationFrame(tick)
  }
  playFrame = requestAnimationFrame(tick)
}

function startPlayback() {
  if (state.position < kept().start || state.position >= kept().end) setState({ position: kept().start })
  player.play(buffers(), mixSettings(), state.position)
  setState({ playing: true })
  followPlayback()
}

function stopPlayback(at = state.position) {
  cancelAnimationFrame(playFrame)
  player.stop()
  setState({ playing: false, position: at })
}

function restartIfPlaying() {
  if (!state.playing) return
  setState({ position: clamp(player.position(), kept().start, kept().end) })
  startPlayback()
}

function seek(seconds: number) {
  setState({ position: clamp(seconds, kept().start, kept().end) })
  if (state.playing) startPlayback()
}

// --- Mixing ---

let retuneTimer = 0

const engine = createEngine({
  onStage: (stage) => setState({ stage }),
  onSilent: () => failMix("We couldn't hear any singing in your voice file. Try another recording."),
  onError: () => failMix('Something went wrong while mixing. Try again, or use a shorter file.'),
  onPrepared(analysis) {
    setState({ analysis, stage: 2, ...(!state.keyChosen && { key: analysis.detected.key }) })
    requestTuning()
  },
  onTuned(tuned) {
    const mixedVoice = context.createBuffer(1, tuned.voice.length, SAMPLE_RATE)
    mixedVoice.copyToChannel(tuned.voice, 0)
    if (state.view === 'mixing') setState({ view: 'done', merge: 1, listen: 'mix' })
    setState({ mixedVoice, tuned, ...(state.musicShift === state.shift && { busy: false, note: '' }) })
    restartIfPlaying()
  },
})

function failMix(note: string) {
  stopPlayback(kept().start)
  setState({ view: 'setup', merge: 0, busy: false, note })
}

function requestTuning() {
  // A voice sung in the original pitch is tuned to the original key first and then moved with the song.
  engine.tune({
    key: state.moveVoice ? state.key : moveKey(state.key, state.shift),
    transpose: state.moveVoice ? state.shift : 0,
    referenceCents: state.analysis?.detected.referenceCents ?? 0,
    amount: state.tuning / 100,
    parts: state.scope === 'parts' ? state.parts : null,
  })
}

function retune() {
  // Before the first mix there is nothing to update. Mixing uses the latest settings.
  if (state.view !== 'done') return
  clearTimeout(retuneTimer)
  setState({ busy: true, note: 'Updating the tuning…' })
  retuneTimer = window.setTimeout(requestTuning, RETUNE_DELAY_MS)
}

let shiftTimer = 0

function shiftSong(change: number) {
  clearTimeout(shiftTimer)
  setState({ shift: clamp(state.shift + change, -MAX_SHIFT, MAX_SHIFT), busy: true, note: 'Changing the song pitch…' })
  shiftTimer = window.setTimeout(() => void renderShift(), SHIFT_DELAY_MS)
}

async function renderShift() {
  const { instrumental, shift } = state
  if (!instrumental) return
  const isCurrent = () => state.instrumental === instrumental && state.shift === shift
  try {
    const music = await transposeSong(instrumental.buffer, shift)
    if (!isCurrent()) return
    setState({ music, musicShift: shift, busy: false, note: '' })
    restartIfPlaying()
    if (state.view === 'done') retune()
  } catch (error) {
    console.error(error)
    if (isCurrent()) setState({ shift: 0, musicShift: 0, music: instrumental.buffer, busy: false, note: "The song pitch couldn't be changed in this browser." })
  }
}

function startMix(at = kept().start) {
  stopPlayback(at)
  setState({ view: 'mixing', stage: 0, note: '' })
  engine.prepare(toMono(state.voice!.buffer), toMono(state.instrumental!.buffer), SAMPLE_RATE)

  const start = performance.now()
  const slide = (now: number) => {
    if (state.view !== 'mixing') return
    const share = reducedMotion.matches ? 1 : clamp((now - start) / MERGE_MS, 0, 1)
    setState({ merge: 1 - (1 - share) ** 3 })
    if (share < 1) requestAnimationFrame(slide)
  }
  requestAnimationFrame(slide)
}

// --- Recording ---

let microphone: Microphone | null = null
let takePeaks: readonly number[] = []

/** The voice as it is before the take starts, so the lead-in can be sung into. */
function voiceUntil(time: number): AudioBuffer | null {
  if (!state.voice) return null
  const samples = toMono(state.voice.buffer).slice(0, Math.max(0, Math.round((time - state.offset) * SAMPLE_RATE)))
  return samples.length ? trackFromSamples('', samples, SAMPLE_RATE).buffer : null
}

async function startRecording() {
  if (state.busy || state.take) return
  stopPlayback()
  const { start, end } = kept()
  const from = state.position < start || state.position > end - SHORTEST_TAKE_SECONDS ? start : state.position
  const { instrumental } = state
  setState({ busy: true, note: 'Waiting for your microphone…' })
  takePeaks = []
  try {
    microphone = await openMicrophone(context, (peak) => {
      if (state.take && player.position() > state.take.from) takePeaks = [...takePeaks, peak]
    })
  } catch (error) {
    console.error(error)
    return setState({ busy: false, note: microphoneProblem(error) })
  }
  if (state.instrumental !== instrumental) {
    microphone.stop()
    return setState({ busy: false, note: '' })
  }

  // A voice kept in the original pitch needs new takes in the original pitch too.
  const music = state.moveVoice ? state.instrumental!.buffer : state.music!
  const settings: MixSettings = { ...mixSettings(), cut: null, listen: 'raw', hidden: null, musicVolume: INITIAL.musicVolume, voiceVolume: INITIAL.voiceVolume }
  player.play({ music, rawVoice: voiceUntil(from), voice: null, presence: null, musicBandBlocks: null }, settings, from - LEAD_IN_SECONDS)
  setState({ view: 'recording', merge: 0, busy: false, note: '', take: { from, sung: -LEAD_IN_SECONDS, peaks: [], remix: state.view === 'done' } })
  const tick = () => {
    if (player.position() >= end) return void finishRecording()
    setState({ position: Math.max(0, player.position()), take: { ...state.take!, sung: player.position() - from, peaks: takePeaks } })
    playFrame = requestAnimationFrame(tick)
  }
  playFrame = requestAnimationFrame(tick)
}

async function finishRecording() {
  if (!microphone || !state.take || state.busy) return
  const { from, remix } = state.take
  const to = Math.min(player.position(), kept().end)
  const songStart = player.songStart()
  const delay = Math.max(0, microphone.delay() + state.micDelay)
  stopPlayback(from)
  setState({ busy: true, note: 'Saving your take…' })
  // The last sung moment is still on its way from the microphone.
  await new Promise((resolve) => setTimeout(resolve, (delay + LATE_AUDIO_SECONDS) * 1000))
  const recorded = microphone.stop()
  microphone = null

  const back = { view: remix ? 'done' : 'setup', merge: remix ? 1 : 0, take: null, busy: false } as const
  if (to - from < SHORTEST_TAKE_SECONDS) return setState({ ...back, note: '' })
  const samples = cutTake(recorded, { songStart, from, to, delay }, SAMPLE_RATE)
  const loudest = samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
  if (loudest < SILENT_PEAK) return setState({ ...back, note: "We couldn't hear you, so nothing was changed. Check that the right microphone is on." })

  const { voice, offset, parts, isRecorded } = state
  const placed = insertTake(voice && { samples: toMono(voice.buffer), offset }, { samples, offset: from }, SAMPLE_RATE)
  const moved = voice ? offset - placed.offset : 0
  setState({
    ...back,
    view: 'setup',
    merge: 0,
    voice: trackFromSamples(voice?.name ?? 'Recorded here', placed.samples, SAMPLE_RATE),
    offset: placed.offset,
    parts: parts.map(({ start, end }) => ({ start: start + moved, end: end + moved })),
    isRecorded: true,
    previous: { voice, offset, parts, isRecorded },
    note: loudest >= CLIPPED_PEAK ? 'That take is too loud in places. Move back from the microphone a little.' : '',
  })
  if (remix) startMix(from)
}

function undoTake() {
  if (!state.previous) return
  const remix = state.view === 'done' && state.previous.voice !== null
  stopPlayback()
  setState({ ...state.previous, previous: null, view: 'setup', merge: 0, mixedVoice: null, tuned: null, note: '' })
  if (remix) startMix(state.position)
}

const canDiscardVoice = () => !state.isRecorded || !state.voice || confirm('This deletes the voice you recorded here. Continue?')

async function save(name: string, render: () => Promise<Blob>) {
  setState({ busy: true, note: 'Preparing your file…' })
  try {
    const url = URL.createObjectURL(await render())
    const link = document.createElement('a')
    link.href = url
    link.download = `${state.instrumental!.name.replace(/\.[^.]+$/, '')} (${name}).wav`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    setState({ busy: false, note: `Saved as ${link.download}` })
  } catch (error) {
    console.error(error)
    setState({ busy: false, note: "Your file couldn't be saved. Close other tabs and try again." })
  }
}

// --- Input ---

async function loadFile(lane: Lane, file: File) {
  setState({ note: `Opening ${file.name}…` })
  try {
    const track = await loadTrack(context, file)
    setState(lane === 'instrumental' ? { instrumental: track, music: track.buffer, note: '' } : { voice: track, isRecorded: false, note: '' })
  } catch (error) {
    console.error(error)
    setState({ note: `${file.name} couldn't be opened. Try an MP3, M4A or WAV file.` })
  }
}

function removeFile(lane: Lane) {
  if (lane === 'voice' && !canDiscardVoice()) return
  engine.close()
  clearTimeout(retuneTimer)
  clearTimeout(shiftTimer)
  stopPlayback(0)
  setState({
    [lane]: null,
    hidden: null,
    view: 'setup',
    merge: 0,
    mixedVoice: null,
    tuned: null,
    busy: false,
    note: '',
    ...(lane === 'instrumental' ? { analysis: null, music: null, musicShift: 0, shift: 0, cut: null, keyChosen: false } : { parts: [], offset: 0, moveVoice: false, isRecorded: false, previous: null }),
  })
}

function bindFiles() {
  for (const lane of LANES) {
    const drop = el(`[data-lane='${lane}'] .drop`)
    const input = el<HTMLInputElement>(`#file-${lane}`)
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (file) void loadFile(lane, file)
      input.value = ''
    })
    drop.addEventListener('dragover', () => drop.classList.add('over'))
    drop.addEventListener('dragleave', () => drop.classList.remove('over'))
    drop.addEventListener('drop', (event) => {
      drop.classList.remove('over')
      const file = event.dataTransfer?.files[0]
      if (file) void loadFile(lane, file)
    })
    el(`[data-hide='${lane}']`).addEventListener('click', () => {
      setState({ hidden: state.hidden === lane ? null : lane })
      player.update(mixSettings())
    })
    el(`[data-remove='${lane}']`).addEventListener('click', () => removeFile(lane))
  }
  // A file dropped outside a lane would otherwise replace the page.
  for (const type of ['dragover', 'drop']) document.addEventListener(type, (event) => event.preventDefault())
}

function bindWave() {
  let edge: keyof Cut | null = null
  let drag: { x: number; time: number; offset: number; moved: boolean } | null = null
  const timeAt = (event: PointerEvent) => clamp((event.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth, 0, 1) * songLength()

  const isLocked = () => state.view === 'mixing' || state.view === 'recording'
  const edgeAt = (event: PointerEvent): keyof Cut | null => {
    if (!state.instrumental || !state.voice || isLocked()) return null
    const x = event.clientX - canvas.getBoundingClientRect().left
    const [toStart, toEnd] = [kept().start, kept().end].map((time) => Math.abs((time / songLength()) * canvas.clientWidth - x))
    if (Math.min(toStart, toEnd) > EDGE_REACH_PX) return null
    return toStart < toEnd ? 'start' : 'end'
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!state.instrumental || isLocked()) return
    if (!state.voice) return seek(timeAt(event))
    edge = edgeAt(event)
    if (edge) return canvas.setPointerCapture(event.pointerId)
    if (state.view === 'setup' && event.offsetY < canvas.clientHeight / 2) return seek(timeAt(event))
    canvas.setPointerCapture(event.pointerId)
    drag = { x: event.clientX, time: timeAt(event), offset: state.offset, moved: false }
  })
  canvas.addEventListener('pointermove', (event) => {
    if (edge) return setState({ cut: moveEdge(state.cut, edge, timeAt(event), songLength()) })
    canvas.classList.toggle('on-edge', !drag && edgeAt(event) !== null)
    if (!drag) return
    drag.moved ||= Math.abs(event.clientX - drag.x) > DRAG_THRESHOLD_PX
    if (!drag.moved) return
    if (state.view === 'setup') {
      setState({ offset: drag.offset + ((event.clientX - drag.x) / canvas.clientWidth) * songLength() })
    } else if (state.scope === 'parts' && state.tuning > 0) {
      const now = timeAt(event)
      setState({ drawnPart: { start: Math.min(drag.time, now) - state.offset, end: Math.max(drag.time, now) - state.offset } })
    }
  })
  canvas.addEventListener('pointerup', () => {
    if (edge) {
      edge = null
      return setCut(state.cut)
    }
    if (!drag) return
    const { time, moved } = drag
    drag = null
    if (state.drawnPart) return commitPart(state.drawnPart)
    if (state.view === 'done') return seek(time)
    if (moved) restartIfPlaying()
  })
  canvas.addEventListener('pointercancel', () => {
    drag = null
    edge = null
    setState({ drawnPart: null })
  })
  new ResizeObserver(draw).observe(canvas)
}

function commitPart(part: Part) {
  setState({ drawnPart: null })
  if (part.end - part.start < SHORTEST_PART) return
  setState({ parts: addPart(state.parts, part) })
  retune()
}

function setCut(cut: Cut | null) {
  setState({ cut })
  if (state.playing) return restartIfPlaying()
  setState({ position: clamp(state.position, kept().start, kept().end) })
}

function nudge(seconds: number) {
  // Nudging a voice recorded here corrects this device's delay, so later takes land in the same place.
  const micDelay = state.isRecorded ? clamp(state.micDelay - seconds, -MAX_MIC_DELAY, MAX_MIC_DELAY) : state.micDelay
  setState({ offset: state.offset + seconds, micDelay })
  restartIfPlaying()
}

function bindControls() {
  el('#earlier').addEventListener('click', () => nudge(-NUDGE_SECONDS))
  el('#later').addEventListener('click', () => nudge(NUDGE_SECONDS))
  el('#cut-start').addEventListener('click', () => setCut(moveEdge(state.cut, 'start', state.position, songLength())))
  el('#cut-end').addEventListener('click', () => setCut(moveEdge(state.cut, 'end', state.position, songLength())))
  el('#cut-voice').addEventListener('click', () => setCut(fitToVoice(state.voice!.peaks, state.voice!.buffer.duration, state.offset, songLength())))
  el('#cut-clear').addEventListener('click', () => setCut(null))
  el('#play').addEventListener('click', () => (state.playing ? stopPlayback() : startPlayback()))
  position.addEventListener('input', () => seek(Number(position.value) * songLength()))

  for (const [id, name] of SLIDERS) {
    const slider = el<HTMLInputElement>(`#${id}`)
    slider.addEventListener('input', () => {
      setState({ [name]: Number(slider.value) })
      if (name === 'tuning') retune()
      else player.update(mixSettings())
    })
  }
  for (const radio of document.querySelectorAll<HTMLInputElement>("[name='listen']")) {
    radio.addEventListener('change', () => {
      setState({ listen: radio.value as State['listen'] })
      player.update(mixSettings())
    })
  }
  for (const radio of document.querySelectorAll<HTMLInputElement>("[name='scope']")) {
    radio.addEventListener('change', () => {
      setState({ scope: radio.value as State['scope'] })
      retune()
    })
  }
  el('#add-part').addEventListener('click', () => {
    const start = state.position - state.offset
    commitPart({ start, end: Math.min(start + NEW_PART_SECONDS, songLength() - state.offset) })
  })

  const keys: Key[] = [{ root: 0, mode: 'any' }, ...NOTES.flatMap((_, root) => (['major', 'minor'] as const).map((mode) => ({ root, mode })))]
  keySelect.append(...keys.map((key) => new Option(keyName(key), keyId(key))))
  keySelect.addEventListener('change', () => {
    const [root, mode] = keySelect.value.split('-')
    setState({ key: moveKey({ root: Number(root), mode: mode as Mode }, -state.shift), keyChosen: true })
    retune()
  })

  mixButton.addEventListener('click', () => startMix())
  for (const button of ['#record', '#record-first']) el(button).addEventListener('click', () => void startRecording())
  el('#stop').addEventListener('click', () => void finishRecording())
  el('#undo-take').addEventListener('click', undoTake)
  downloadButton.addEventListener('click', () => void save('cover', () => exportMix(buffers(), mixSettings())))
  el('#save-music').addEventListener('click', () => {
    const { music, shift } = state
    const channels = Array.from({ length: music!.numberOfChannels }, (_, side) => music!.getChannelData(side))
    void save(shift === 0 ? 'original pitch' : `pitch ${shiftName(shift)}`, async () => new Blob([encodeWav(channels, SAMPLE_RATE)], { type: 'audio/wav' }))
  })
  el('#pitch-down').addEventListener('click', () => shiftSong(-1))
  el('#pitch-up').addEventListener('click', () => shiftSong(1))
  el<HTMLInputElement>('#with-voice').addEventListener('change', (event) => {
    setState({ moveVoice: (event.currentTarget as HTMLInputElement).checked })
    if (state.view === 'done') retune()
  })
  el('#reset').addEventListener('click', () => {
    if (!canDiscardVoice()) return
    engine.close()
    clearTimeout(retuneTimer)
    clearTimeout(shiftTimer)
    stopPlayback(0)
    setState({ ...INITIAL, micDelay: state.micDelay })
  })
}

bindFiles()
bindWave()
bindControls()
render()
void openLastProject()
