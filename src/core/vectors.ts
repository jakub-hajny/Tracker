import { pixelsPerUnit } from './coords'
import type { Calibration, Vec2 } from './project'

/** A world-space vector (units/s or units/s², y up) as an image-px displacement (y down). */
export function worldVectorToImage(cal: Calibration, v: Vec2, seconds: number): Vec2 {
  const s = pixelsPerUnit(cal) * seconds
  const c = Math.cos(cal.angle)
  const n = Math.sin(cal.angle)
  return { x: (v.x * c - v.y * n) * s, y: -(v.x * n + v.y * c) * s }
}

/**
 * Seconds (or s² for acceleration) that turn a vector into its arrow, so a typical magnitude
 * (90th percentile, ignoring the odd spike) draws `fraction` of the video diagonal.
 */
export function autoVectorScale(magnitudes: number[], cal: Calibration, diagonal: number, fraction = 0.15): number | null {
  const sorted = magnitudes.filter((m) => Number.isFinite(m) && m > 0).sort((a, b) => a - b)
  if (!sorted.length) return null
  const typical = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]
  return (diagonal * fraction) / (typical * pixelsPerUnit(cal))
}
