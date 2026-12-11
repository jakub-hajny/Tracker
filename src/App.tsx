import { useEffect, useRef, useState } from 'react'
import { startAutotrack, stopAutotrack } from './state/autotrack'
import { loadProjectFile, loadVideoFile, restoreAndAutosave, saveProjectFile } from './state/persist'
import { useStore } from './state/store'
import { SidePanel } from './ui/SidePanel'
import { Timeline } from './ui/Timeline'
import { Toolbar } from './ui/Toolbar'
import { Viewer } from './ui/Viewer'

interface LaunchQueue {
  setConsumer(consumer: (params: { files: FileSystemFileHandle[] }) => void): void
}

const SAMPLE_URL = `${import.meta.env.BASE_URL}samples/projectile.mp4`

export default function App() {
  const videoInput = useRef<HTMLInputElement>(null)
  const projectInput = useRef<HTMLInputElement>(null)
  const notice = useStore((s) => s.notice)
  const [dragover, setDragover] = useState(false)
  const notify = useStore.getState().notify

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(null), 6000)
    return () => clearTimeout(timer)
  }, [notice, notify])

  async function openVideo(file: File) {
    const { project } = useStore.getState()
    const hasWork = project.tracks.some((t) => Object.keys(t.points).length)
    const sameFile = project.video?.name === file.name && project.video.size === file.size
    if (hasWork && !sameFile && !confirm('Start a new project with this video? Unsaved tracks will be lost.')) return
    try {
      await loadVideoFile(file)
    } catch (e) {
      console.error(e)
      notify(`Couldn't open “${file.name}”. Try an MP4 (H.264) file.`)
    }
  }

  const openVideoRef = useRef(openVideo)
  useEffect(() => {
    openVideoRef.current = openVideo
  })

  async function openProject(file: File) {
    try {
      const { needsVideo } = await loadProjectFile(file)
      if (needsVideo) notify(`Project loaded. Now open its video, “${needsVideo}”.`)
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not open project.')
    }
  }

  async function openSample() {
    try {
      const blob = await (await fetch(SAMPLE_URL)).blob()
      await openVideo(new File([blob], 'projectile.mp4', { type: 'video/mp4' }))
    } catch {
      notify('Could not load the sample video.')
    }
  }

  function onFiles(files: FileList | null) {
    const file = files?.[0]
    if (!file) return
    if (file.name.endsWith('.json')) void openProject(file)
    else void openVideo(file)
  }

  useEffect(() => {
    void restoreAndAutosave()
    // Installed PWA: videos opened from the OS ("Open with…") arrive through the launch queue.
    const launchQueue = (window as { launchQueue?: LaunchQueue }).launchQueue
    launchQueue?.setConsumer(async ({ files }) => {
      const file = await files[0]?.getFile()
      if (file) void openVideoRef.current(file)
    })
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement
      if (el.closest('input, select, textarea')) return
      const s = useStore.getState()
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()

      if (mod && key === 'z') s[e.shiftKey ? 'redo' : 'undo']()
      else if (mod && key === 'y') s.redo()
      else if (mod && key === 's') saveProjectFile()
      else if (mod && key === 'o') videoInput.current?.click()
      else if (mod) return
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') s.step((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1))
      else if (e.key === 'Home') s.setFrame(s.project.clip.startFrame)
      else if (e.key === 'End') s.setFrame(s.project.clip.endFrame)
      else if (e.key === ' ' && s.video) s.setPlaying(!s.playing)
      else if (key === 'v') s.setTool('select')
      else if (key === 'm' && s.video) s.setTool('mark')
      else if (e.key === 'Escape') {
        if (s.autotrack.running) stopAutotrack()
        else s.setTool('select')
      } else if (key === 'a' && s.video) void startAutotrack()
      else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selection) {
        s.setPoint(s.selection.trackId, s.selection.frame, null)
        s.select(null)
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault()
        setDragover(true)
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragover(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragover(false)
        onFiles(e.dataTransfer.files)
      }}
    >
      <Toolbar onOpenVideo={() => videoInput.current?.click()} onOpenProject={() => projectInput.current?.click()} />
      <main className={`main ${dragover ? 'dragover' : ''}`}>
        <section className="workspace">
          <Viewer onOpen={() => videoInput.current?.click()} onSample={openSample} />
          <Timeline />
        </section>
        <SidePanel />
      </main>
      <input
        ref={videoInput}
        type="file"
        accept="video/*,.mp4,.mov,.m4v,.webm"
        hidden
        data-testid="video-input"
        onChange={(e) => {
          onFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={projectInput}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          onFiles(e.target.files)
          e.target.value = ''
        }}
      />
      {notice && (
        <div className="toast" role="status" onClick={() => notify(null)}>
          {notice}
        </div>
      )}
    </div>
  )
}
