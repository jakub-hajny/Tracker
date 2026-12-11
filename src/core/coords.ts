import type { Calibration, Vec2 } from './project'

/** Image pixels per world unit, from the calibration stick. */
export function pixelsPerUnit(cal: Calibration): number {
  const { a, b, length } = cal.stick
  const px = Math.hypot(b.x - a.x, b.y - a.y)
  return length > 0 && px > 0 ? px / length : 1
}

/** Image px (y down) → world units (y up, x along the rotated axis). */
export function imageToWorld(cal: Calibration, p: Vec2): Vec2 {
  const s = pixelsPerUnit(cal)
  const dx = p.x - cal.origin.x
  const dy = cal.origin.y - p.y
  const c = Math.cos(cal.angle)
  const n = Math.sin(cal.angle)
  return { x: (dx * c + dy * n) / s, y: (-dx * n + dy * c) / s }
}

export function worldToImage(cal: Calibration, w: Vec2): Vec2 {
  const s = pixelsPerUnit(cal)
  const c = Math.cos(cal.angle)
  const n = Math.sin(cal.angle)
  const dx = (w.x * c - w.y * n) * s
  const dy = (w.x * n + w.y * c) * s
  return { x: cal.origin.x + dx, y: cal.origin.y - dy }
}

/** Screen angle (radians, counterclockwise) of the direction from `from` to `to` in image px. */
export function screenAngle(from: Vec2, to: Vec2): number {
  return Math.atan2(from.y - to.y, to.x - from.x)
}
