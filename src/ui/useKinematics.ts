import { useMemo } from 'react'
import { computeKinematics, type KinematicRow } from '../core/kinematics'
import type { Track } from '../core/project'
import { useStore } from '../state/store'

export interface TrackData {
  track: Track
  rows: KinematicRow[]
}

export function useKinematics(): TrackData[] {
  const tracks = useStore((s) => s.project.tracks)
  const calibration = useStore((s) => s.project.calibration)
  const clip = useStore((s) => s.project.clip)
  const frameTimes = useStore((s) => s.video?.info.frameTimes)
  const gravity = useStore((s) => s.project.gravity)
  return useMemo(
    () =>
      tracks.map((track) => ({
        track,
        rows: computeKinematics(track, calibration, clip, frameTimes ?? [], gravity),
      })),
    [tracks, calibration, clip, frameTimes, gravity],
  )
}
