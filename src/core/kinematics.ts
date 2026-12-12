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
  /** Momentum m·v. */
  px: number | null
  py: number | null
  p: number | null
  /** Kinetic energy ½·m·v². */
  K: number | null
  /** Gravitational potential energy m·g·y, with y up from the origin. */
  U: number | null
  /** Total mechanical energy K + U. */
  E: number | null
}

/** A kinematic row plus any data-function columns, keyed by function name. */
export type DataRow = KinematicRow & Record<string, number | null>

/** A built-in quantity or a data function's name. */
export type Variable = string

export interface VariableInfo {
  key: Variable
  label: string
  unit: (lengthUnit: string) => string
}

export const VARIABLES: VariableInfo[] = [
  { key: 't', label: 't', unit: () => 's' },
  { key: 'x', label: 'x', unit: (u) => u },
  { key: 'y', label: 'y', unit: (u) => u },
  { key: 'vx', label: 'vₓ', unit: (u) => `${u}/s` },
  { key: 'vy', label: 'vᵧ', unit: (u) => `${u}/s` },
  { key: 'v', label: '|v|', unit: (u) => `${u}/s` },
  { key: 'ax', label: 'aₓ', unit: (u) => `${u}/s²` },
  { key: 'ay', label: 'aᵧ', unit: (u) => `${u}/s²` },
  { key: 'a', label: '|a|', unit: (u) => `${u}/s²` },
  { key: 'px', label: 'pₓ', unit: (u) => momentumUnit(u) },
  { key: 'py', label: 'pᵧ', unit: (u) => momentumUnit(u) },
  { key: 'p', label: '|p|', unit: (u) => momentumUnit(u) },
  { key: 'K', label: 'K', unit: (u) => energyUnit(u) },
  { key: 'U', label: 'U', unit: (u) => energyUnit(u) },
  { key: 'E', label: 'E', unit: (u) => energyUnit(u) },
]

export const momentumUnit = (u: string) => `kg·${u}/s`
export const energyUnit = (u: string) => (u === 'm' ? 'J' : `kg·${u}²/s²`)

export const STANDARD_GRAVITY = 9.81

/** Metres per length unit, for the units g can be converted to. */
const METRES: Record<string, number> = { m: 1, cm: 0.01, mm: 0.001, km: 1000, ft: 0.3048, in: 0.0254, yd: 0.9144 }

/** g in the project's length units per s², or null for a unit it can't convert to. */
export function gravityIn(units: string, gravity = STANDARD_GRAVITY): number | null {
  const m = METRES[units.trim()]
  return m ? gravity / m : null
}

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
  /** Gravitational acceleration in m/s², for potential energy. */
  gravity = STANDARD_GRAVITY,
): KinematicRow[] {
  const m = track.mass
  const g = gravityIn(cal.units, gravity)
  const frames = clipFrames(clip)
  const times = clipTimes(clip, frameTimes, frames)
  const pos = frames.map((f) => {
    const p = track.points[f]
    return p ? imageToWorld(cal, p) : null
  })

  return frames.map((frame, i) => {
    const t = times[i]
    const p = pos[i]
    const row: KinematicRow = {
      frame,
      t,
      x: p?.x ?? null,
      y: p?.y ?? null,
      vx: null,
      vy: null,
      v: null,
      ax: null,
      ay: null,
      a: null,
      px: null,
      py: null,
      p: null,
      K: null,
      U: p && g !== null ? m * g * p.y : null,
      E: null,
    }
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
    row.px = m * row.vx
    row.py = m * row.vy
    row.p = m * row.v
    row.K = 0.5 * m * row.v * row.v
    if (row.U !== null) row.E = row.K + row.U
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

/** Built-in variables followed by the given data functions. */
export function variablesWith(functions: { name: string; unit: string }[]): VariableInfo[] {
  return [...VARIABLES, ...functions.map((f) => ({ key: f.name, label: f.name, unit: () => f.unit }))]
}

export function toCSV(rows: KinematicRow[], units: string, variables: VariableInfo[] = VARIABLES): string {
  const cell = (v: unknown) => (typeof v === 'number' ? String(v) : '')
  const quote = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const header = ['frame', ...variables.map((v) => quote(v.unit(units) ? `${v.key} (${v.unit(units)})` : v.key))]
  const lines = rows.map((r) => [r.frame, ...variables.map((v) => cell((r as DataRow)[v.key]))].join(','))
  return [header.join(','), ...lines].join('\n') + '\n'
}
