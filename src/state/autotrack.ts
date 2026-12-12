import { defaultTemplateRadius, evolveTemplate, findTemplate, makeTemplate, type Pixels } from '../core/autotrack'
import type { Vec2 } from '../core/project'
import { useStore } from './store'

const EVOLVE_RATE = 0.15
const EVOLVE_MIN_SCORE = 0.9

let stopRequested = false

export function stopAutotrack() {
  stopRequested = true
}

/**
 * Follows the active track's point from the current frame to the end of the clip
 * (or, with direction −1, back to its start), matching a template of the marked object
 * in each step. Stops where the match gets weak, so the user can re-mark there and
 * continue. The whole run is one undo step.
 */
export async function startAutotrack(direction: 1 | -1 = 1) {
  const store = useStore.getState()
  const { video, activeTrackId, project, autotrack } = store
  if (!video || autotrack.running) return
  const track = project.tracks.find((t) => t.id === activeTrackId)
  const startFrame = store.frame
  const key = track?.points[startFrame]
  if (!track || !key) {
    store.notify('Mark the object in this frame first, then autotrack from here.')
    return
  }
  const { stepSize, startFrame: clipStart, endFrame } = project.clip
  const step = stepSize * direction
  const inClip = (f: number) => f >= clipStart && f <= endFrame
  if (!inClip(startFrame + step)) {
    store.notify(
      direction > 0
        ? 'This is the last frame of the clip; there is nothing ahead to track.'
        : 'This is the first frame of the clip; there is nothing before it to track.',
    )
    return
  }

  const { width, height } = video.info
  const r = autotrack.templateRadius ?? defaultTemplateRadius(width, height)
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!

  async function frameCrop(frame: number, center: Vec2, half: number): Promise<{ img: Pixels; origin: Vec2 } | null> {
    const bmp = (await video!.getFrame(frame)) ?? (await video!.getFrame(frame))
    if (!bmp) return null
    ctx.drawImage(bmp, 0, 0)
    const x0 = Math.max(0, Math.floor(center.x - half))
    const y0 = Math.max(0, Math.floor(center.y - half))
    const x1 = Math.min(width, Math.ceil(center.x + half) + 1)
    const y1 = Math.min(height, Math.ceil(center.y + half) + 1)
    if (x1 <= x0 || y1 <= y0) return null
    return { img: ctx.getImageData(x0, y0, x1 - x0, y1 - y0), origin: { x: x0, y: y0 } }
  }

  stopRequested = false
  store.setAutotrack({ running: true, score: null })
  let lostAt: number | null = null
  let tracked = 0
  try {
    const keyCrop = await frameCrop(startFrame, key, r + 1)
    const cx = Math.round(key.x)
    const cy = Math.round(key.y)
    let template = keyCrop && makeTemplate(keyCrop.img, cx - keyCrop.origin.x, cy - keyCrop.origin.y, r)
    if (!template) {
      store.notify('Can’t autotrack from here: the point is too close to the edge or the area around it is featureless.')
      return
    }
    // The template is centred on a whole pixel; keep the user's sub-pixel offset from it.
    const offset = { x: key.x - cx, y: key.y - cy }

    const path: Vec2[] = [{ x: cx, y: cy }]
    for (let f = startFrame + step; inClip(f); f += step) {
      if (stopRequested) break
      const last = path[path.length - 1]
      const prev = path[path.length - 2]
      const vel = prev ? { x: last.x - prev.x, y: last.y - prev.y } : { x: 0, y: 0 }
      const speed = Math.hypot(vel.x, vel.y)

      // Look where constant velocity predicts first, then widen around the last position
      // (catches bounces and sudden stops).
      const attempts = [
        { center: { x: last.x + vel.x, y: last.y + vel.y }, radius: prev ? Math.round(Math.max(2 * r, speed + r)) : 3 * r },
        { center: last, radius: Math.round(2 * speed + 2 * r) },
      ]
      let best: { x: number; y: number; score: number; img: Pixels; origin: Vec2 } | null = null
      for (const { center, radius } of attempts) {
        const crop = await frameCrop(f, center, radius + r + 1)
        if (stopRequested || !crop) break
        const m = findTemplate(crop.img, template, center, radius, crop.origin)
        if (m && (!best || m.score > best.score)) best = { ...m, ...crop }
        if (best && best.score >= useStore.getState().autotrack.minScore) break
      }
      if (stopRequested) break
      if (!best || best.score < useStore.getState().autotrack.minScore) {
        lostAt = f
        break
      }

      const s = useStore.getState()
      if (s.frame !== f - step) break // the user navigated away: stop quietly
      if (tracked === 0) s.beginGesture()
      s.setPoint(track.id, f, { x: best.x + offset.x, y: best.y + offset.y }, { record: false })
      s.setFrame(f)
      s.setAutotrack({ score: best.score })
      tracked++
      path.push({ x: best.x, y: best.y })

      if (best.score >= EVOLVE_MIN_SCORE) {
        template = evolveTemplate(
          template,
          best.img,
          Math.round(best.x) - best.origin.x,
          Math.round(best.y) - best.origin.y,
          EVOLVE_RATE,
        )
      }
    }
  } finally {
    useStore.getState().setAutotrack({ running: false })
  }

  const s = useStore.getState()
  if (lostAt !== null) {
    s.setFrame(lostAt)
    s.notify(`Lost “${track.name}” at frame ${lostAt}. Mark it there and autotrack again to continue.`)
  } else if (tracked && !stopRequested) {
    s.notify(
      `Tracked “${track.name}” ${direction > 0 ? '' : 'backward '}through ${tracked} frames. ` +
        'Check the trail and drag any points that slipped.',
    )
  }
}
