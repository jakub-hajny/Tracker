import { imageToWorld } from './coords'
import { clipFrames, type Calibration, type ClipSettings, type Track } from './project'

export interface KinematicRow {
  frame: number
  t: number
  x: number | null
  y: number | null
  vx: number | null
  vy: number | null
  v: number | null
  ax: number | null
  ay: number | null
  a: number | null
}

export type Variable = Exclude<keyof KinematicRow, 'frame'>

export const VARIABLES: { key: Variable; label: string; unit: (u: string) => string }[] = [
  { key: 't', label: 't', unit: () => 's' },
  { key: 'x', label: 'x', unit: (u) => u },
  { key: 'y', label: 'y', unit: (u) => u },
  { key: 'vx', label: 'vₓ', unit: (u) => `${u}/s` },
  { key: 'vy', label: 'vᵧ', unit: (u) => `${u}/s` },
  { key: 'v', label: '|v|', unit: (u) => `${u}/s` },
  { key: 'ax', label: 'aₓ', unit: (u) => `${u}/s²` },
  { key: 'ay', label: 'aᵧ', unit: (u) => `${u}/s²` },
  { key: 'a', label: '|a|', unit: (u) => `${u}/s²` },
]

/** Seconds of each frame relative to the clip start. */
export function clipTimes(clip: ClipSettings, frameTimes: number[], frames: number[]): number[] {
  const fps = clip.fpsOverride
  if (fps) return frames.map((f) => (f - clip.startFrame) / fps)
  const t0 = frameTimes[clip.startFrame] ?? 0
  return frames.map((f) => (frameTimes[f] ?? f / 30) - t0)
}

/**
 * Positions, velocities and accelerations for each clip frame.
 * Derivatives use central differences over neighbouring clip frames, which
 * stay exact for non-uniform timestamps (variable-frame-rate phone video).
 */
export function computeKinematics(
  track: Track,
  cal: Calibration,
  clip: ClipSettings,
  frameTimes: number[],
): KinematicRow[] {
  const frames = clipFrames(clip)
  const times = clipTimes(clip, frameTimes, frames)
  const pos = frames.map((f) => {
    const p = track.points[f]
    return p ? imageToWorld(cal, p) : null
  })

  return frames.map((frame, i) => {
    const t = times[i]
    const p = pos[i]
    const row: KinematicRow = { frame, t, x: p?.x ?? null, y: p?.y ?? null, vx: null, vy: null, v: null, ax: null, ay: null, a: null }
    const prev = pos[i - 1]
    const next = pos[i + 1]
    if (!p || !prev || !next) return row

    const h1 = t - times[i - 1]
    const h2 = times[i + 1] - t
    row.vx = (next.x - prev.x) / (h1 + h2)
    row.vy = (next.y - prev.y) / (h1 + h2)
    row.v = Math.hypot(row.vx, row.vy)
    row.ax = (2 * ((next.x - p.x) / h2 - (p.x - prev.x) / h1)) / (h1 + h2)
    row.ay = (2 * ((next.y - p.y) / h2 - (p.y - prev.y) / h1)) / (h1 + h2)
    row.a = Math.hypot(row.ax, row.ay)
    return row
  })
}

export function formatNumber(v: number | null, digits = 4): string {
  if (v === null || !Number.isFinite(v)) return ''
  if (v === 0) return '0'
  const abs = Math.abs(v)
  if (abs >= 1e5 || abs < 1e-3) return v.toExponential(digits - 1)
  return Number(v.toPrecision(digits)).toString()
}

export function toCSV(rows: KinematicRow[], units: string): string {
  const header = ['frame', ...VARIABLES.map((v) => `${v.key} (${v.unit(units)})`)]
  const lines = rows.map((r) =>
    [r.frame, ...VARIABLES.map((v) => (r[v.key] === null ? '' : String(r[v.key])))].join(','),
  )
  return [header.join(','), ...lines].join('\n') + '\n'
}
