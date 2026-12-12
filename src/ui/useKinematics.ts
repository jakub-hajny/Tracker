import { useMemo } from 'react'
import { compileFunctions, applyFunctions } from '../core/functions'
import { computeKinematics, gravityIn, variablesWith, type DataRow, type VariableInfo } from '../core/kinematics'
import type { Track } from '../core/project'
import { useStore } from '../state/store'

export interface TrackData {
  track: Track
  rows: DataRow[]
}

const NO_FUNCTIONS: never[] = []

/** The project's data functions, compiled once per change. */
export function useCompiledFunctions() {
  const functions = useStore((s) => s.project.functions ?? NO_FUNCTIONS)
  return useMemo(() => compileFunctions(functions), [functions])
}

/** Every variable that plots, tables and exports can show, including working data functions. */
export function useVariables(): VariableInfo[] {
  const compiled = useCompiledFunctions()
  return useMemo(() => variablesWith(compiled.order.map((o) => o.fn)), [compiled])
}

export function useKinematics(): TrackData[] {
  const tracks = useStore((s) => s.project.tracks)
  const calibration = useStore((s) => s.project.calibration)
  const clip = useStore((s) => s.project.clip)
  const frameTimes = useStore((s) => s.video?.info.frameTimes)
  const gravity = useStore((s) => s.project.gravity)
  const compiled = useCompiledFunctions()
  return useMemo(() => {
    const g = gravityIn(calibration.units, gravity)
    return tracks.map((track) => {
      const rows = computeKinematics(track, calibration, clip, frameTimes ?? [], gravity) as DataRow[]
      return { track, rows: compiled.order.length ? applyFunctions(rows, compiled, { m: track.mass, g }) : rows }
    })
  }, [tracks, calibration, clip, frameTimes, gravity, compiled])
}
