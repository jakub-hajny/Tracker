import { create } from 'zustand'
import { emptyProject, newTrack, type Project, type Track, type Vec2 } from '../core/project'
import type { VideoSource } from '../video/types'

export type Tool = 'select' | 'mark'

export interface AutotrackState {
  running: boolean
  /** Match score of the latest tracked frame. */
  score: number | null
  /** Template half-size in px; null picks one from the video size. */
  templateRadius: number | null
  /** Stop when the best match scores below this. */
  minScore: number
}

export interface PointSelection {
  trackId: string
  frame: number
}

interface State {
  project: Project
  /** Library id of the open project; null until it has something worth keeping. */
  projectId: string | null
  past: Project[]
  future: Project[]
  video: VideoSource | null
  frame: number
  tool: Tool
  activeTrackId: string | null
  selection: PointSelection | null
  playing: boolean
  show: {
    axes: boolean
    stick: boolean
    trails: boolean
    velocity: boolean
    acceleration: boolean
    /** Draw vectors at every marked frame (a motion diagram), not just the current one. */
    vectorsEverywhere: boolean
  }
  /** Multiplies the automatic vector length. */
  vectorLength: number
  autotrack: AutotrackState
  notice: string | null

  /** Apply an edit. `record: false` skips the undo history (use inside a gesture). */
  edit(fn: (p: Project) => Project, opts?: { record?: boolean }): void
  /** Snapshot for undo before a drag, whose moves then edit with `record: false`. */
  beginGesture(): void
  undo(): void
  redo(): void
  /** Replace the whole session, e.g. after opening a video or a project file. */
  load(project: Project, video: VideoSource | null, projectId: string | null): void
  setProjectId(id: string): void
  rename(name: string): void
  setFrame(frame: number): void
  step(direction: number): void
  setTool(tool: Tool): void
  setPlaying(playing: boolean): void
  toggle(key: keyof State['show']): void
  setVectorLength(length: number): void
  setAutotrack(patch: Partial<AutotrackState>): void
  notify(notice: string | null): void
  select(selection: PointSelection | null): void
  setActiveTrack(id: string | null): void
  addTrack(): void
  updateTrack(id: string, patch: Partial<Omit<Track, 'id' | 'points'>>): void
  removeTrack(id: string): void
  setPoint(trackId: string, frame: number, point: Vec2 | null, opts?: { record?: boolean }): void
  /** Mark the active track at the current frame and advance by the step size. */
  mark(point: Vec2): void
}

const HISTORY_LIMIT = 200

export const useStore = create<State>()((set, get) => ({
  project: emptyProject(),
  projectId: null,
  past: [],
  future: [],
  video: null,
  frame: 0,
  tool: 'select',
  activeTrackId: null,
  selection: null,
  playing: false,
  show: { axes: true, stick: true, trails: true, velocity: false, acceleration: false, vectorsEverywhere: false },
  vectorLength: 1,
  autotrack: { running: false, score: null, templateRadius: null, minScore: 0.7 },
  notice: null,

  edit(fn, opts = {}) {
    const { project, past } = get()
    const next = fn(project)
    if (next === project) return
    if (opts.record === false) set({ project: next })
    else set({ project: next, past: [...past, project].slice(-HISTORY_LIMIT), future: [] })
  },

  beginGesture() {
    const { project, past } = get()
    set({ past: [...past, project].slice(-HISTORY_LIMIT), future: [] })
  },

  undo() {
    const { past, project, future } = get()
    const prev = past.at(-1)
    if (!prev) return
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], selection: null })
  },

  redo() {
    const { past, project, future } = get()
    const next = future[0]
    if (!next) return
    set({ project: next, past: [...past, project], future: future.slice(1), selection: null })
  },

  load(project, video, projectId) {
    const old = get().video
    if (old && old !== video) old.close()
    set({
      project,
      projectId,
      video,
      past: [],
      future: [],
      frame: project.clip.startFrame,
      selection: null,
      playing: false,
      activeTrackId: project.tracks[0]?.id ?? null,
      tool: 'select',
    })
  },

  setProjectId(id) {
    set({ projectId: id })
  },

  rename(name) {
    const trimmed = name.trim()
    if (trimmed) get().edit((p) => (p.name === trimmed ? p : { ...p, name: trimmed }))
  },

  setFrame(frame) {
    const max = (get().video?.info.frameCount ?? 1) - 1
    set({ frame: Math.max(0, Math.min(max, Math.round(frame))) })
  },

  step(direction) {
    const { frame, project } = get()
    const { startFrame, endFrame, stepSize } = project.clip
    // Snap onto the clip's step grid, then move.
    const index = Math.round((frame - startFrame) / stepSize) + direction
    const lastIndex = Math.floor((endFrame - startFrame) / stepSize)
    get().setFrame(startFrame + Math.max(0, Math.min(lastIndex, index)) * stepSize)
  },

  setTool(tool) {
    if (tool === 'mark' && !get().activeTrackId) get().addTrack()
    set({ tool })
  },

  setPlaying(playing) {
    set({ playing })
  },

  toggle(key) {
    set((s) => ({ show: { ...s.show, [key]: !s.show[key] } }))
  },

  setVectorLength(vectorLength) {
    set({ vectorLength })
  },

  setAutotrack(patch) {
    set((s) => ({ autotrack: { ...s.autotrack, ...patch } }))
  },

  notify(notice) {
    set({ notice })
  },

  select(selection) {
    set({ selection })
  },

  setActiveTrack(id) {
    set({ activeTrackId: id })
  },

  addTrack() {
    const track = newTrack(get().project.tracks)
    get().edit((p) => ({ ...p, tracks: [...p.tracks, track] }))
    set({ activeTrackId: track.id })
  },

  updateTrack(id, patch) {
    get().edit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }))
  },

  removeTrack(id) {
    get().edit((p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== id) }))
    const { activeTrackId, project, selection } = get()
    if (activeTrackId === id) set({ activeTrackId: project.tracks[0]?.id ?? null })
    if (selection?.trackId === id) set({ selection: null })
  },

  setPoint(trackId, frame, point, opts) {
    get().edit(
      (p) => ({
        ...p,
        tracks: p.tracks.map((t) => {
          if (t.id !== trackId) return t
          const points = { ...t.points }
          if (point) points[frame] = point
          else delete points[frame]
          return { ...t, points }
        }),
      }),
      opts,
    )
  },

  mark(point) {
    const { activeTrackId, frame, project } = get()
    if (!activeTrackId) return
    get().setPoint(activeTrackId, frame, point)
    set({ selection: { trackId: activeTrackId, frame } })
    if (frame < project.clip.endFrame) get().step(1)
  },
}))

export const activeTrack = (s: State) => s.project.tracks.find((t) => t.id === s.activeTrackId) ?? null
