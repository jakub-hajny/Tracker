/** Point in image pixel coordinates (origin top-left, y down). */
import type { DataFunction } from './functions'

export interface Vec2 {
  x: number
  y: number
}

export interface Calibration {
  /** Calibration stick endpoints in image px and the real-world distance between them. */
  stick: { a: Vec2; b: Vec2; length: number }
  units: string
  /** World origin in image px. */
  origin: Vec2
  /** Rotation of the world x axis, radians, counterclockwise as seen on screen. */
  angle: number
}

export interface Track {
  id: string
  name: string
  color: string
  mass: number
  /** Marked positions in image px, keyed by frame index. */
  points: Record<number, Vec2>
}

export interface ClipSettings {
  startFrame: number
  endFrame: number
  stepSize: number
  /** Overrides the file's timestamps with a uniform rate, e.g. for slow-motion footage. */
  fpsOverride: number | null
}

export interface VideoMeta {
  name: string
  size: number
  width: number
  height: number
  frameCount: number
  fps: number
}

export interface Project {
  version: typeof PROJECT_VERSION
  name: string
  video: VideoMeta | null
  clip: ClipSettings
  calibration: Calibration
  tracks: Track[]
  /** Gravitational acceleration in m/s² for potential energy; standard gravity when absent. */
  gravity?: number
  /** User-defined data columns, computed for every track. */
  functions?: DataFunction[]
}

export const PROJECT_VERSION = 1

const TRACK_COLORS = ['#e5484d', '#3e63dd', '#30a46c', '#f76b15', '#8e4ec6', '#12a594']

export function emptyProject(): Project {
  return {
    version: PROJECT_VERSION,
    name: 'Untitled',
    video: null,
    clip: { startFrame: 0, endFrame: 0, stepSize: 1, fpsOverride: null },
    calibration: defaultCalibration(640, 480),
    tracks: [],
  }
}

export function defaultCalibration(width: number, height: number): Calibration {
  return {
    stick: {
      a: { x: width / 3, y: height * 0.85 },
      b: { x: (width * 2) / 3, y: height * 0.85 },
      length: 1,
    },
    units: 'm',
    origin: { x: width / 2, y: height / 2 },
    angle: 0,
  }
}

/** A fresh project fitted to a newly loaded video. */
export function projectForVideo(video: VideoMeta): Project {
  return {
    ...emptyProject(),
    name: video.name.replace(/\.[^.]+$/, ''),
    video,
    clip: { startFrame: 0, endFrame: video.frameCount - 1, stepSize: 1, fpsOverride: null },
    calibration: defaultCalibration(video.width, video.height),
  }
}

export function newTrack(existing: Track[]): Track {
  let n = existing.length + 1
  while (existing.some((t) => t.name === `mass ${n}`)) n++
  return {
    id: crypto.randomUUID(),
    name: `mass ${n}`,
    color: TRACK_COLORS[existing.length % TRACK_COLORS.length],
    mass: 1,
    points: {},
  }
}

/** Frames analysed by the clip: start, start+step, … ≤ end. */
export function clipFrames(clip: ClipSettings): number[] {
  const frames: number[] = []
  const step = Math.max(1, Math.round(clip.stepSize))
  for (let f = clip.startFrame; f <= clip.endFrame; f += step) frames.push(f)
  return frames
}

export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2)
}

export class ProjectParseError extends Error {}

export function parseProject(json: string): Project {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    throw new ProjectParseError('File is not valid JSON.')
  }
  if (!isRecord(data) || typeof data.version !== 'number') {
    throw new ProjectParseError('Not a tracker project file.')
  }
  if (data.version > PROJECT_VERSION) {
    throw new ProjectParseError(`Project version ${data.version} is newer than this app supports.`)
  }
  const p = data as unknown as Project
  if (!isRecord(p.clip) || !isRecord(p.calibration) || !Array.isArray(p.tracks)) {
    throw new ProjectParseError('Project file is missing required sections.')
  }
  return p
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
