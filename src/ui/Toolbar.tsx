import {
  ChevronDown,
  ChevronsLeft,
  Crosshair,
  Download,
  Eye,
  FilePlus2,
  FileUp,
  FolderOpen,
  LayoutGrid,
  Monitor,
  Moon,
  MousePointer2,
  Plus,
  Redo2,
  Spline,
  Square,
  Sun,
  Undo2,
  Wand2,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { startAutotrack, stopAutotrack } from '../state/autotrack'
import { saveProjectFile } from '../state/persist'
import { useStore } from '../state/store'

type Theme = 'system' | 'light' | 'dark'

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem('theme') as Theme) || 'system'
    } catch {
      return 'system'
    }
  })
  useEffect(() => {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('theme', theme)
    } catch {
      /* storage unavailable */
    }
  }, [theme])
  const order: Theme[] = ['system', 'light', 'dark']
  return [theme, () => setTheme(order[(order.indexOf(theme) + 1) % order.length])]
}

export interface FileActions {
  onNew: () => void
  onProjects: () => void
  onOpenVideo: () => void
  onImport: () => void
}

function MenuItem({ icon, label, shortcut, disabled, onClick }: {
  icon: ReactNode
  label: string
  shortcut?: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button role="menuitem" disabled={disabled} onClick={onClick}>
      {icon} {label}
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  )
}

function FileMenu({ onNew, onProjects, onOpenVideo, onImport }: FileActions) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const ref = useRef<HTMLDivElement>(null)
  const hasProject = useStore((s) => !!s.project.video || s.project.tracks.length > 0)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const run = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }

  return (
    <div className="menu-anchor" ref={ref}>
      <button
        className="btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          // The toolbar scrolls sideways on narrow screens, so the menu is fixed rather than nested.
          const r = e.currentTarget.getBoundingClientRect()
          setPos({ left: r.left, top: r.bottom + 4 })
          setOpen(!open)
        }}
      >
        File <ChevronDown size={14} />
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="File" style={{ position: 'fixed', right: 'auto', ...pos }}>
          <MenuItem icon={<FilePlus2 size={15} />} label="New project" onClick={run(onNew)} />
          <MenuItem icon={<LayoutGrid size={15} />} label="Projects…" shortcut="⇧⌘O" onClick={run(onProjects)} />
          <div className="menu-sep" />
          <MenuItem icon={<FolderOpen size={15} />} label="Open video…" shortcut="⌘O" onClick={run(onOpenVideo)} />
          <MenuItem icon={<FileUp size={15} />} label="Import project file… (.json, .trk, .trz)" onClick={run(onImport)} />
          <MenuItem
            icon={<Download size={15} />}
            label="Export project file"
            shortcut="⌘S"
            disabled={!hasProject}
            onClick={run(saveProjectFile)}
          />
        </div>
      )}
    </div>
  )
}

/** A letter with a vector arrow over it, drawn rather than relying on a combining glyph. */
function VecLetter({ letter }: { letter: string }) {
  return (
    <span className="vec-letter">
      <svg width="11" height="5" viewBox="0 0 11 5" aria-hidden>
        <path d="M0.5 2.5H9M7 0.75L9.75 2.5L7 4.25" fill="none" stroke="currentColor" strokeWidth="1.1" />
      </svg>
      {letter}
    </span>
  )
}

function ProjectName() {
  const name = useStore((s) => s.project.name)
  const blank = useStore((s) => !s.projectId && !s.project.video && !s.project.tracks.length)
  return (
    <input
      className="field project-title"
      aria-label="Project name"
      title="Rename project"
      defaultValue={name}
      key={name}
      placeholder="Untitled"
      disabled={blank}
      size={Math.max(8, Math.min(28, name.length + 1))}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => {
        if (e.target.value.trim()) useStore.getState().rename(e.target.value)
        else e.target.value = name
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = name
          e.currentTarget.blur()
        }
      }}
    />
  )
}

export function Toolbar(actions: FileActions) {
  const tool = useStore((s) => s.tool)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const tracks = useStore((s) => s.project.tracks)
  const activeTrackId = useStore((s) => s.activeTrackId)
  const show = useStore((s) => s.show)
  const hasVideo = useStore((s) => !!s.video)
  const autotracking = useStore((s) => s.autotrack.running)
  const { undo, redo, setTool, setActiveTrack, addTrack, toggle } = useStore.getState()
  const [theme, cycleTheme] = useTheme()
  const ThemeIcon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor

  return (
    <header className="toolbar">
      <button className="brand" title="All projects" onClick={actions.onProjects}>
        <Spline size={20} />
        <span>Tracker</span>
      </button>

      <FileMenu {...actions} />
      <ProjectName />

      <div className="sep" />
      <button className="btn" title="Undo (⌘Z)" disabled={!canUndo} onClick={undo}>
        <Undo2 size={16} />
      </button>
      <button className="btn" title="Redo (⇧⌘Z)" disabled={!canRedo} onClick={redo}>
        <Redo2 size={16} />
      </button>

      <div className="sep" />
      <div className="segmented" role="group" aria-label="Tool">
        <button className="btn" title="Select & move (V)" aria-label="Select" aria-pressed={tool === 'select'} onClick={() => setTool('select')}>
          <MousePointer2 size={15} />
          <span className="label">Select</span>
        </button>
        <button
          className="btn"
          title="Mark points (M)" aria-label="Mark"
          aria-pressed={tool === 'mark'}
          disabled={!hasVideo}
          onClick={() => setTool('mark')}
        >
          <Crosshair size={15} />
          <span className="label">Mark</span>
        </button>
      </div>

      <select
        className="field"
        aria-label="Active track"
        value={activeTrackId ?? ''}
        disabled={!tracks.length}
        onChange={(e) => setActiveTrack(e.target.value || null)}
        style={{ maxWidth: 140 }}
      >
        {!tracks.length && <option value="">No tracks</option>}
        {tracks.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <button className="btn" title="New track" disabled={!hasVideo} onClick={addTrack}>
        <Plus size={16} />
      </button>
      {autotracking ? (
        <button className="btn" aria-pressed title="Stop autotracking (Esc)" onClick={stopAutotrack}>
          <Square size={14} />
          <span className="label">Stop</span>
        </button>
      ) : (
        <div className="segmented" role="group" aria-label="Autotrack">
          <button
            className="btn"
            title="Autotrack backward from this frame (⇧A): follows the marked point back to the start of the clip"
            aria-label="Autotrack backward"
            disabled={!hasVideo || !activeTrackId}
            onClick={() => void startAutotrack(-1)}
          >
            <ChevronsLeft size={15} />
          </button>
          <button
            className="btn"
            title="Autotrack from this frame (A): follows the marked point to the end of the clip"
            aria-label="Autotrack"
            disabled={!hasVideo || !activeTrackId}
            onClick={() => void startAutotrack(1)}
          >
            <Wand2 size={15} />
            <span className="label">Autotrack</span>
          </button>
        </div>
      )}

      <div className="spacer" />

      <div className="segmented" role="group" aria-label="Show">
        <button className="btn" aria-pressed={show.axes} title="Show axes" onClick={() => toggle('axes')}>
          Axes
        </button>
        <button className="btn" aria-pressed={show.stick} title="Show calibration stick" onClick={() => toggle('stick')}>
          Stick
        </button>
        <button className="btn" aria-pressed={show.trails} title="Show trails" aria-label="Trails" onClick={() => toggle('trails')}>
          <Eye size={14} />
          <span className="label">Trails</span>
        </button>
        <button
          className="btn vec-toggle"
          aria-pressed={show.velocity}
          title="Show velocity vectors"
          aria-label="Velocity vectors"
          onClick={() => toggle('velocity')}
        >
          <VecLetter letter="v" />
        </button>
        <button
          className="btn vec-toggle"
          aria-pressed={show.acceleration}
          title="Show acceleration vectors"
          aria-label="Acceleration vectors"
          onClick={() => toggle('acceleration')}
        >
          <VecLetter letter="a" />
        </button>
      </div>
      <button className="btn" title={`Theme: ${theme}`} onClick={cycleTheme}>
        <ThemeIcon size={16} />
      </button>
    </header>
  )
}
