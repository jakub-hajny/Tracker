import { openDB, type IDBPDatabase } from 'idb'
import { parseProject, projectForVideo, serializeProject, type Project, type VideoMeta } from '../core/project'
import { openVideo } from '../video/open'
import type { VideoSource } from '../video/types'
import { useStore } from './store'

const MAX_STORED_VIDEO = 1024 * 1024 * 1024

let dbPromise: Promise<IDBPDatabase> | null = null
function db() {
  dbPromise ??= openDB('tracker', 1, {
    upgrade(d) {
      d.createObjectStore('kv')
    },
  })
  return dbPromise
}

async function put(key: string, value: unknown) {
  try {
    await (await db()).put('kv', value, key)
  } catch (e) {
    console.warn(`Could not save ${key}`, e)
  }
}

async function get<T>(key: string): Promise<T | undefined> {
  try {
    return (await (await db()).get('kv', key)) as T | undefined
  } catch {
    return undefined
  }
}

export function videoMeta(src: VideoSource): VideoMeta {
  const { name, size, width, height, frameCount, fps } = src.info
  return { name, size, width, height, frameCount, fps }
}

function sameVideo(a: VideoMeta | null, b: VideoMeta): boolean {
  return !!a && a.name === b.name && a.size === b.size
}

/** Opens a video, keeping the current project if it was made for this same file. */
export async function loadVideoFile(file: File) {
  const src = await openVideo(file)
  const meta = videoMeta(src)
  const { project } = useStore.getState()
  const next = sameVideo(project.video, meta) ? { ...project, video: meta } : projectForVideo(meta)
  useStore.getState().load(next, src)
  if (file.size <= MAX_STORED_VIDEO) void put('video', file)
}

export async function loadProjectFile(file: File): Promise<{ needsVideo: string | null }> {
  const project = parseProject(await file.text())
  const { video } = useStore.getState()
  if (video && project.video && sameVideo(project.video, videoMeta(video))) {
    useStore.getState().load(project, video)
    return { needsVideo: null }
  }
  // Leave the project waiting until its video is opened; loadVideoFile picks it up by name/size.
  useStore.getState().load(project, null)
  return { needsVideo: project.video?.name ?? null }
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

/** Restores the last session (project + video) and keeps the project autosaved. */
let restored = false

export async function restoreAndAutosave() {
  if (restored) return
  restored = true
  const [json, file] = await Promise.all([get<string>('project'), get<File>('video')])
  if (json) {
    try {
      const project = parseProject(json)
      let src: VideoSource | null = null
      if (file && project.video && file.name === project.video.name && file.size === project.video.size) {
        src = await openVideo(new File([file], file.name, { type: file.type }))
      }
      useStore.getState().load(project, src)
    } catch (e) {
      console.warn('Could not restore last session', e)
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let last: Project = useStore.getState().project
  useStore.subscribe((s) => {
    if (s.project === last) return
    last = s.project
    clearTimeout(timer)
    timer = setTimeout(() => void put('project', serializeProject(last)), 400)
  })
}
