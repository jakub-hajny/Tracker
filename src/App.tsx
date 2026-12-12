import { useEffect, useRef, useState } from 'react'
import { startAutotrack, stopAutotrack } from './state/autotrack'
import {
  loadTrackerFile,
  loadProjectFile,
  loadVideoFile,
  newProject,
  openProject as openLibraryProject,
  restoreAndAutosave,
  saveProjectFile,
} from './state/persist'
import { useStore } from './state/store'
import { ProjectList, ProjectsDialog } from './ui/Projects'
import { SidePanel } from './ui/SidePanel'
import { Timeline } from './ui/Timeline'
import { Toolbar } from './ui/Toolbar'
import { useProjects } from './ui/useProjects'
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
  const [projectsOpen, setProjectsOpen] = useState(false)
  const notify = useStore.getState().notify

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(null), 6000)
    return () => clearTimeout(timer)
  }, [notice, notify])

  // A different video starts a new project; the current one stays in the library.
  async function openVideo(file: File) {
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
      if (/\.(trk|trz)$/i.test(file.name)) {
        const { needsVideo, notes } = await loadTrackerFile(file)
        setProjectsOpen(false)
        const lead = needsVideo ? `Tracker project imported. Now open its video, “${needsVideo}”.` : 'Tracker project imported.'
        notify([lead, ...notes].join(' '))
        return
      }
      const { needsVideo } = await loadProjectFile(file)
      setProjectsOpen(false)
      if (needsVideo) notify(`Project imported. Now open its video, “${needsVideo}”.`)
    } catch (e) {
      console.error(e)
      notify(e instanceof Error ? e.message : 'Could not open project.')
    }
  }

  async function openFromLibrary(id: string) {
    setProjectsOpen(false)
    if (id === useStore.getState().projectId && useStore.getState().video) return
    try {
      const { needsVideo } = await openLibraryProject(id)
      if (needsVideo) notify(`Open “${needsVideo}” to continue this project.`)
    } catch (e) {
      console.error(e)
      notify(e instanceof Error ? e.message : 'Could not open the project.')
    }
  }

  function startNewProject() {
    setProjectsOpen(false)
    void newProject()
  }

  const fileActions = {
    onNew: startNewProject,
    onProjects: () => setProjectsOpen(true),
    onOpenVideo: () => videoInput.current?.click(),
    onImport: () => projectInput.current?.click(),
  }
  const projects = useProjects()
  const hasVideo = useStore((s) => !!s.video)
  const projectId = useStore((s) => s.projectId)
  const recent = projects?.filter((p) => p.id !== projectId)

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
    if (/\.(json|trk|trz)$/i.test(file.name)) void openProject(file)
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
      else if (mod && key === 'o' && e.shiftKey) setProjectsOpen(true)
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
      } else if (key === 'a' && s.video) void startAutotrack(e.shiftKey ? -1 : 1)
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
      <Toolbar {...fileActions} />
      <main className={`main ${dragover ? 'dragover' : ''}`}>
        <section className="workspace">
          <Viewer
            onOpen={() => videoInput.current?.click()}
            onSample={openSample}
            home={
              !hasVideo &&
              !!recent?.length && (
                <section className="recent" aria-label="Recent projects">
                  <h3>
                    Recent projects <span className="spacer" />
                    <button className="btn" onClick={() => setProjectsOpen(true)}>
                      See all ({projects!.length})
                    </button>
                  </h3>
                  <ProjectList projects={recent} onOpen={(id) => void openFromLibrary(id)} limit={6} />
                </section>
              )
            }
          />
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
        accept=".json,.trk,.trz,application/json"
        hidden
        data-testid="project-input"
        onChange={(e) => {
          onFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <ProjectsDialog
        open={projectsOpen}
        onClose={() => setProjectsOpen(false)}
        onOpenProject={(id) => void openFromLibrary(id)}
        onNew={startNewProject}
        onImport={() => projectInput.current?.click()}
      />
      {notice && (
        <div className="toast" role="status" onClick={() => notify(null)}>
          {notice}
        </div>
      )}
    </div>
  )
}
