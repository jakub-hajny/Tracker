import { openDB, type IDBPDatabase } from 'idb'
import {
  emptyProject,
  parseProject,
  projectForVideo,
  serializeProject,
  type Project,
  type VideoMeta,
} from '../core/project'
import { importTrk, TrkError } from '../core/trk'
import { readZip } from '../core/zip'
import { openVideo } from '../video/open'
import type { VideoSource } from '../video/types'
import { stopAutotrack } from './autotrack'
import { useStore } from './store'

const MAX_STORED_VIDEO = 1024 * 1024 * 1024
const THUMB_WIDTH = 320

/** A project as kept in the browser's library. */
export interface ProjectRecord {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  json: string
  /** Key of the stored video file, see `videoKey`. */
  videoKey: string | null
  videoName: string | null
  trackCount: number
  pointCount: number
  thumbnail: Blob | null
}

export type ProjectSummary = Omit<ProjectRecord, 'json'>

let dbPromise: Promise<IDBPDatabase> | null = null
function db() {
  dbPromise ??= openDB('tracker', 2, {
    async upgrade(d, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) d.createObjectStore('kv')
      if (oldVersion < 2) {
        d.createObjectStore('projects', { keyPath: 'id' })
        d.createObjectStore('videos')
      }
      // Version 1 kept a single session in kv; move it into the library.
      if (oldVersion === 1) {
        const kv = tx.objectStore('kv')
        const json = (await kv.get('project')) as string | undefined
        const file = (await kv.get('video')) as File | undefined
        await kv.delete('project')
        await kv.delete('video')
        if (!json) return
        try {
          const project = parseProject(json)
          const record = makeRecord(crypto.randomUUID(), project, null)
          await tx.objectStore('projects').put(record)
          if (file && record.videoKey && project.video?.size === file.size) {
            await tx.objectStore('videos').put(file, record.videoKey)
          }
          await kv.put(record.id, 'current')
        } catch (e) {
          console.warn('Could not migrate the last session', e)
        }
      }
    },
  })
  return dbPromise
}

function videoKey(v: { name: string; size: number }) {
  return `${v.size}:${v.name}`
}

function makeRecord(id: string, project: Project, prev: ProjectRecord | null | undefined): ProjectRecord {
  const now = Date.now()
  return {
    id,
    name: project.name,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
    json: serializeProject(project),
    videoKey: project.video ? videoKey(project.video) : null,
    videoName: project.video?.name ?? null,
    trackCount: project.tracks.length,
    pointCount: project.tracks.reduce((n, t) => n + Object.keys(t.points).length, 0),
    // A different video means a different picture.
    thumbnail: prev && prev.videoKey === (project.video ? videoKey(project.video) : null) ? prev.thumbnail : null,
  }
}

function notifyError(what: string, e: unknown) {
  console.warn(what, e)
  const quota = e instanceof DOMException && e.name === 'QuotaExceededError'
  useStore.getState().notify(quota ? `${what}: browser storage is full. Delete some projects.` : `${what}.`)
}

export function videoMeta(src: VideoSource): VideoMeta {
  const { name, size, width, height, frameCount, fps } = src.info
  return { name, size, width, height, frameCount, fps }
}

/** Size 0 means unknown (a project imported from Tracker), so only the name has to match. */
function sameVideo(a: VideoMeta | null, b: VideoMeta): boolean {
  return !!a && a.name === b.name && (a.size === b.size || a.size === 0)
}

/** Attaches a video's real details, keeping the clip inside its frames. */
function withVideo(project: Project, meta: VideoMeta): Project {
  const last = meta.frameCount - 1
  const startFrame = Math.min(project.clip.startFrame, last)
  const endFrame = Math.max(startFrame, Math.min(project.clip.endFrame, last))
  return { ...project, video: meta, clip: { ...project.clip, startFrame, endFrame } }
}

const isBlank = (p: Project) => !p.video && !p.tracks.length && p.name === emptyProject().name
const pointCount = (p: Project) => p.tracks.reduce((n, t) => n + Object.keys(t.points).length, 0)

// ---------- Library change notifications ----------

const listeners = new Set<() => void>()
export function onLibraryChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const libraryChanged = () => listeners.forEach((fn) => fn())

// ---------- Saving the open project ----------

let saveTimer: ReturnType<typeof setTimeout> | undefined
let saving: Promise<void> = Promise.resolve()

/** Writes the open project to the library now, giving it an id if it has become worth keeping. */
export function saveNow(): Promise<void> {
  clearTimeout(saveTimer)
  saveTimer = undefined
  const { project } = useStore.getState()
  let { projectId } = useStore.getState()
  if (!projectId) {
    if (isBlank(project)) return saving
    projectId = crypto.randomUUID()
    useStore.getState().setProjectId(projectId)
    void setCurrent(projectId)
  }
  const id = projectId
  saving = saving.then(async () => {
    try {
      const d = await db()
      const tx = d.transaction('projects', 'readwrite')
      const prev = (await tx.store.get(id)) as ProjectRecord | undefined
      await tx.store.put(makeRecord(id, project, prev))
      await tx.done
      libraryChanged()
    } catch (e) {
      notifyError('Could not save the project', e)
    }
  })
  return saving
}

function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => void saveNow(), 400)
}

/** Bumped whenever another project is put on screen, so slower loads that started earlier give up. */
let generation = 0

/** Saves anything pending before the open project is replaced. */
async function flush() {
  stopAutotrack()
  if (saveTimer !== undefined) await saveNow()
  else await saving
}

async function setCurrent(id: string | null) {
  try {
    const d = await db()
    if (id) await d.put('kv', id, 'current')
    else await d.delete('kv', 'current')
  } catch (e) {
    console.warn('Could not remember the open project', e)
  }
}

async function storeVideo(file: File) {
  if (file.size > MAX_STORED_VIDEO) return
  try {
    await (await db()).put('videos', file, videoKey(file))
  } catch (e) {
    notifyError('Could not keep the video for next time', e)
  }
}

/** A small JPEG of the clip's first frame for the project list. */
async function saveThumbnail(id: string, src: VideoSource, frame: number) {
  try {
    const bmp = (await src.getFrame(frame)) ?? (await src.getFrame(frame))
    if (!bmp) return
    const w = Math.min(THUMB_WIDTH, bmp.width)
    const h = Math.round((bmp.height * w) / bmp.width)
    const canvas = new OffscreenCanvas(w, h)
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 })
    await saving
    const d = await db()
    const tx = d.transaction('projects', 'readwrite')
    const record = (await tx.store.get(id)) as ProjectRecord | undefined
    if (record) await tx.store.put({ ...record, thumbnail: blob })
    await tx.done
    libraryChanged()
  } catch (e) {
    console.warn('Could not make a thumbnail', e)
  }
}

/** Puts a project on screen and saves it, adding a thumbnail if it lacks one. */
async function show(project: Project, src: VideoSource | null, id: string | null) {
  useStore.getState().load(project, src, id)
  await saveNow()
  const current = useStore.getState().projectId
  void setCurrent(current)
  if (src && current) {
    const record = (await (await db()).get('projects', current)) as ProjectRecord | undefined
    if (record && !record.thumbnail) void saveThumbnail(current, src, project.clip.startFrame)
  }
}

// ---------- Library operations ----------

export async function listProjects(): Promise<ProjectSummary[]> {
  try {
    const records = (await (await db()).getAll('projects')) as ProjectRecord[]
    return records
      .map(({ json: _json, ...summary }) => summary)
      .sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

/** Starts an empty project. The previous one stays in the library. */
export async function newProject() {
  generation++
  await flush()
  useStore.getState().load(emptyProject(), null, null)
  await setCurrent(null)
}

/** Opens a library project with its stored video. Resolves with the video it still needs, if any. */
export async function openProject(id: string): Promise<{ needsVideo: string | null }> {
  const gen = ++generation
  await flush()
  const d = await db()
  const record = (await d.get('projects', id)) as ProjectRecord | undefined
  if (!record) throw new Error('That project no longer exists.')
  const project = parseProject(record.json)
  const state = useStore.getState()

  let src: VideoSource | null = null
  if (state.video && project.video && sameVideo(project.video, videoMeta(state.video))) {
    src = state.video
  } else if (record.videoKey) {
    const file = (await d.get('videos', record.videoKey)) as File | undefined
    if (file) src = await openVideo(new File([file], file.name, { type: file.type }))
  }
  if (gen !== generation) {
    if (src !== state.video) src?.close()
    return { needsVideo: null }
  }
  useStore.getState().load(project, src, id)
  await setCurrent(id)
  if (src && !record.thumbnail) void saveThumbnail(id, src, project.clip.startFrame)
  return { needsVideo: !src && project.video ? project.video.name : null }
}

export async function renameProject(id: string, name: string) {
  const trimmed = name.trim()
  if (!trimmed) return
  if (useStore.getState().projectId === id) {
    useStore.getState().rename(trimmed)
    await saveNow()
    return
  }
  const d = await db()
  const record = (await d.get('projects', id)) as ProjectRecord | undefined
  if (!record) return
  const project = { ...parseProject(record.json), name: trimmed }
  await d.put('projects', { ...record, name: trimmed, json: serializeProject(project), updatedAt: Date.now() })
  libraryChanged()
}

export async function duplicateProject(id: string): Promise<string | null> {
  if (useStore.getState().projectId === id) await flush()
  const d = await db()
  const record = (await d.get('projects', id)) as ProjectRecord | undefined
  if (!record) return null
  const project = parseProject(record.json)
  const names = new Set(((await d.getAll('projects')) as ProjectRecord[]).map((r) => r.name))
  let name = `${project.name} copy`
  for (let n = 2; names.has(name); n++) name = `${project.name} copy ${n}`
  const copy: ProjectRecord = {
    ...makeRecord(crypto.randomUUID(), { ...project, name }, null),
    thumbnail: record.thumbnail,
  }
  await d.put('projects', copy)
  libraryChanged()
  return copy.id
}

/** Deletes a project, and its stored video when no other project uses it. */
export async function deleteProject(id: string) {
  if (useStore.getState().projectId === id) {
    generation++
    clearTimeout(saveTimer)
    saveTimer = undefined
    await saving
    stopAutotrack()
    useStore.getState().load(emptyProject(), null, null)
    await setCurrent(null)
  }
  const d = await db()
  const tx = d.transaction(['projects', 'videos'], 'readwrite')
  const projects = tx.objectStore('projects')
  const record = (await projects.get(id)) as ProjectRecord | undefined
  await projects.delete(id)
  if (record?.videoKey) {
    const others = (await projects.getAll()) as ProjectRecord[]
    if (!others.some((r) => r.videoKey === record.videoKey)) await tx.objectStore('videos').delete(record.videoKey)
  }
  await tx.done
  libraryChanged()
}

// ---------- Files ----------

/**
 * Opens a video. It attaches to the open project when that was made for this file or
 * has no marks yet; otherwise it starts a new project and the old one stays in the library.
 */
export async function loadVideoFile(file: File) {
  const gen = ++generation
  const src = await openVideo(file)
  if (gen !== generation) return src.close()
  const meta = videoMeta(src)
  await flush()
  const { project, projectId } = useStore.getState()
  void storeVideo(file)
  if (sameVideo(project.video, meta)) {
    await show(withVideo(project, meta), src, projectId)
  } else {
    const keepId = pointCount(project) === 0 ? projectId : null
    await show(projectForVideo(meta), src, keepId)
  }
}

/** Imports a `.tracker.json` file as a new library project. */
export async function loadProjectFile(file: File): Promise<{ needsVideo: string | null }> {
  const gen = ++generation
  const project = parseProject(await file.text())
  await flush()
  const d = await db()
  const { video } = useStore.getState()
  let src: VideoSource | null = null
  if (video && project.video && sameVideo(project.video, videoMeta(video))) src = video
  else if (project.video) {
    const stored = (await d.get('videos', videoKey(project.video))) as File | undefined
    if (stored) src = await openVideo(new File([stored], stored.name, { type: stored.type }))
  }
  if (gen !== generation) {
    if (src !== video) src?.close()
    return { needsVideo: null }
  }
  await show(project, src, crypto.randomUUID())
  // Without a video the project waits; loadVideoFile picks it up by name and size.
  return { needsVideo: !src && project.video ? project.video.name : null }
}

export interface TrackerImportResult {
  needsVideo: string | null
  /** Things the user should know, e.g. tracks that weren't brought over. */
  notes: string[]
}

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|mkv|avi)$/i

/**
 * Imports an OSP Tracker project: a .trk, or a .trz package with its video. The project is
 * added to the library; a .trk's video is attached when the user opens a file with its name.
 */
export async function loadTrackerFile(file: File): Promise<TrackerImportResult> {
  const gen = ++generation
  let xml: string
  let trkName = file.name
  let videoFile: File | null = null
  const notes: string[] = []

  if (/\.trz$/i.test(file.name)) {
    const entries = readZip(await file.arrayBuffer())
    const trks = entries.filter((e) => /\.trk$/i.test(e.name)).sort((a, b) => a.name.length - b.name.length)
    if (!trks.length) throw new TrkError('This .trz package has no Tracker project (.trk) in it.')
    if (trks.length > 1) notes.push(`The package has ${trks.length} projects; opened “${baseName(trks[0].name)}”.`)
    trkName = baseName(trks[0].name)
    xml = new TextDecoder().decode(await trks[0].read())
    const imported = importTrk(xml, trkName)
    if (imported.videoPath && !imported.imageSequence) {
      const dir = trks[0].name.slice(0, trks[0].name.lastIndexOf('/') + 1)
      const wanted = normalizePath(dir + imported.videoPath)
      const entry =
        entries.find((e) => normalizePath(e.name) === wanted) ??
        entries.find((e) => baseName(e.name) === baseName(imported.videoPath!) && VIDEO_EXT.test(e.name))
      if (entry) videoFile = new File([(await entry.read()) as BlobPart], baseName(entry.name), { type: mimeOf(entry.name) })
    }
  } else {
    xml = await file.text()
  }

  const imported = importTrk(xml, trkName)
  const { project } = imported
  if (imported.skipped.length) notes.push(`Not brought over: ${imported.skipped.join(', ')}.`)
  if (imported.imageSequence) notes.push('Its video is an image sequence, which this app can’t open yet.')

  let src: VideoSource | null = null
  if (videoFile) {
    try {
      src = await openVideo(videoFile)
      project.video = { ...videoMeta(src), name: videoFile.name }
      Object.assign(project, withVideo(project, project.video))
      void storeVideo(videoFile)
    } catch (e) {
      console.warn('Could not open the packaged video', e)
      notes.push(`Its video “${videoFile.name}” couldn’t be opened in this browser.`)
    }
  }
  if (gen !== generation) {
    src?.close()
    return { needsVideo: null, notes: [] }
  }
  await flush()
  await show(project, src, crypto.randomUUID())
  return { needsVideo: !src && project.video && !imported.imageSequence ? project.video.name : null, notes }
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
function normalizePath(path: string): string {
  const out: string[] = []
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return out.join('/')
}
function mimeOf(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg' }[ext] ?? ''
}

export function downloadText(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function saveProjectFile() {
  const { project } = useStore.getState()
  downloadText(`${project.name || 'project'}.tracker.json`, serializeProject(project))
}

// ---------- Startup ----------

let restored = false

/** Reopens the project that was open last time and keeps edits autosaved. */
export async function restoreAndAutosave() {
  if (restored) return
  restored = true
  try {
    const current = (await (await db()).get('kv', 'current')) as string | undefined
    if (current) {
      const { needsVideo } = await openProject(current)
      if (needsVideo) useStore.getState().notify(`Open “${needsVideo}” to continue this project.`)
    }
  } catch (e) {
    console.warn('Could not restore the last project', e)
  }

  // Autosave edits. Switching projects goes through load(), which saves explicitly.
  useStore.subscribe((s, prev) => {
    if (s.project !== prev.project && s.projectId === prev.projectId) scheduleSave()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && saveTimer !== undefined) void saveNow()
  })
}
