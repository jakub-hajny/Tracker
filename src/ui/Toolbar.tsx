import {
  Crosshair,
  Eye,
  FileJson,
  FolderOpen,
  Monitor,
  Moon,
  MousePointer2,
  Plus,
  Redo2,
  Save,
  Spline,
  Square,
  Sun,
  Undo2,
  Wand2,
} from 'lucide-react'
import { useEffect, useState } from 'react'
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

export function Toolbar({ onOpenVideo, onOpenProject }: { onOpenVideo: () => void; onOpenProject: () => void }) {
  const tool = useStore((s) => s.tool)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const tracks = useStore((s) => s.project.tracks)
  const activeTrackId = useStore((s) => s.activeTrackId)
  const show = useStore((s) => s.show)
  const hasVideo = useStore((s) => !!s.video)
  const autotracking = useStore((s) => s.autotrack.running)
  const hasProject = useStore((s) => !!s.project.video)
  const { undo, redo, setTool, setActiveTrack, addTrack, toggle } = useStore.getState()
  const [theme, cycleTheme] = useTheme()
  const ThemeIcon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor

  return (
    <header className="toolbar">
      <div className="brand">
        <Spline size={20} />
        <span>Tracker</span>
      </div>

      <button className="btn" title="Open video (⌘O)" aria-label="Open video" onClick={onOpenVideo}>
        <FolderOpen size={16} />
          <span className="label">Video</span>
      </button>
      <button className="btn" title="Open project" onClick={onOpenProject}>
        <FileJson size={16} />
          <span className="label">Project</span>
      </button>
      <button className="btn" title="Save project (⌘S)" disabled={!hasProject} onClick={saveProjectFile}>
        <Save size={16} />
      </button>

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
        <button
          className="btn"
          title="Autotrack from this frame (A): follows the marked point to the end of the clip"
          aria-label="Autotrack"
          disabled={!hasVideo || !activeTrackId}
          onClick={() => void startAutotrack()}
        >
          <Wand2 size={15} />
          <span className="label">Autotrack</span>
        </button>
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
      </div>
      <button className="btn" title={`Theme: ${theme}`} onClick={cycleTheme}>
        <ThemeIcon size={16} />
      </button>
    </header>
  )
}
