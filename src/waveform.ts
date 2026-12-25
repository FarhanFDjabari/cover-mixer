export interface WaveLayer {
  peaks: readonly number[]
  duration: number
  offset: number
  gain: number
  color: string
}

export interface WaveScene {
  music: WaveLayer | null
  voice: WaveLayer | null
  /** The recording in progress, drawn over the voice it replaces. */
  take: WaveLayer | null
  /** Tuned stretches as shares of the song, from 0 to 1. */
  parts: readonly { start: number; end: number }[]
  partColor: string
  /** The kept section as shares of the song, from 0 to 1. */
  cut: { start: number; end: number }
  groundColor: string
  songDuration: number
  position: number
  playheadColor: string
  /** 0 keeps the waves in separate lanes, 1 overlays them on one line. */
  merge: number
}

const BAR_WIDTH = 2
const BAR_STEP = 5
const CHIP_SPACE = 48
// Once merged, both track labels sit above the shared wave.
const MERGED_CHIP_SPACE = 92
const EDGE = 14
const HANDLE_WIDTH = 6
const HANDLE_HEIGHT = 36

function drawLayer(ctx: CanvasRenderingContext2D, layer: WaveLayer, songDuration: number, width: number, centre: number, halfHeight: number) {
  ctx.fillStyle = layer.color
  for (let x = 0; x < width; x += BAR_STEP) {
    const progress = ((x / width) * songDuration - layer.offset) / layer.duration
    if (progress < 0 || progress >= 1) continue
    const peak = layer.peaks[Math.floor(progress * layer.peaks.length)]
    const half = Math.max(1, Math.min(1, peak * layer.gain) * halfHeight)
    ctx.beginPath()
    ctx.roundRect(x, centre - half, BAR_WIDTH, half * 2, BAR_WIDTH / 2)
    ctx.fill()
  }
}

export function drawScene(canvas: HTMLCanvasElement, scene: WaveScene) {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const ratio = window.devicePixelRatio
  canvas.width = width * ratio
  canvas.height = height * ratio

  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(ratio, ratio)

  const laneHalf = (height / 2 - CHIP_SPACE - EDGE) / 2
  const mergedHalf = (height - MERGED_CHIP_SPACE - EDGE) / 2
  const halfHeight = laneHalf + (mergedHalf - laneHalf) * scene.merge
  const mergedCentre = MERGED_CHIP_SPACE + mergedHalf
  const centreFor = (laneTop: number) => {
    const laneCentre = laneTop + CHIP_SPACE + laneHalf
    return laneCentre + (mergedCentre - laneCentre) * scene.merge
  }

  ctx.fillStyle = scene.partColor
  ctx.globalAlpha = 0.16
  for (const { start, end } of scene.parts) {
    ctx.beginPath()
    ctx.roundRect(start * width, centreFor(height / 2) - halfHeight, (end - start) * width, halfHeight * 2, 8)
    ctx.fill()
  }
  ctx.globalAlpha = 1

  if (scene.music) drawLayer(ctx, scene.music, scene.songDuration, width, centreFor(0), halfHeight)
  if (scene.voice) drawLayer(ctx, scene.voice, scene.songDuration, width, centreFor(height / 2), halfHeight)
  if (scene.take) {
    const centre = centreFor(height / 2)
    ctx.fillStyle = scene.groundColor
    ctx.fillRect((scene.take.offset / scene.songDuration) * width, centre - halfHeight, (scene.take.duration / scene.songDuration) * width, halfHeight * 2)
    if (scene.take.peaks.length) drawLayer(ctx, scene.take, scene.songDuration, width, centre, halfHeight)
  }

  if (scene.music) {
    const lanes = scene.voice || scene.take ? [0, height / 2] : [0]
    const [left, right] = [scene.cut.start * width, scene.cut.end * width]
    ctx.fillStyle = scene.groundColor
    ctx.globalAlpha = 0.78
    const top = centreFor(0) - halfHeight
    ctx.fillRect(0, top, left, height)
    ctx.fillRect(right, top, width - right, height)
    ctx.globalAlpha = 1

    ctx.fillStyle = scene.playheadColor
    // The edges can be dragged only once there is a voice to fit the song to.
    for (const edge of scene.voice ? [Math.max(1, left), Math.min(width - 1, right)] : []) {
      const handle = Math.min(width - HANDLE_WIDTH, Math.max(0, edge - HANDLE_WIDTH / 2))
      for (const laneTop of lanes) {
        ctx.fillRect(edge - 0.5, centreFor(laneTop) - halfHeight, 1, halfHeight * 2)
        ctx.beginPath()
        ctx.roundRect(handle, centreFor(laneTop) - HANDLE_HEIGHT / 2, HANDLE_WIDTH, HANDLE_HEIGHT, HANDLE_WIDTH / 2)
        ctx.fill()
      }
    }
    const x = Math.min(width - 2, scene.position * width)
    for (const laneTop of lanes) ctx.fillRect(x, centreFor(laneTop) - halfHeight, 2, halfHeight * 2)
  }
}
