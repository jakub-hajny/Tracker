import { Copy, FileUp, Film, MoreHorizontal, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  deleteProject,
  duplicateProject,
  renameProject,
  type ProjectSummary,
} from '../state/persist'
import { useProjects } from './useProjects'
import { useStore } from '../state/store'

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
function timeAgo(ms: number): string {
  const s = (ms - Date.now()) / 1000
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ]
  for (const [unit, size] of units) if (Math.abs(s) >= size) return relative.format(Math.round(s / size), unit)
  return 'just now'
}

function Thumb({ blob }: { blob: Blob | null }) {
  const img = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!blob || !img.current) return
    const url = URL.createObjectURL(blob)
    img.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [blob])
  return <div className="thumb">{blob ? <img ref={img} alt="" /> : <Film size={22} />}</div>
}

function ProjectCard({ p, onOpen }: { p: ProjectSummary; onOpen: (id: string) => void }) {
  const isOpen = useStore((s) => s.projectId === p.id)
  const [renaming, setRenaming] = useState(false)
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menu])

  const details = [p.videoName ?? 'No video', `${p.trackCount} ${p.trackCount === 1 ? 'track' : 'tracks'}`, `${p.pointCount} pts`]

  return (
    <li className={`project-card ${isOpen ? 'current' : ''}`} data-testid="project-card">
      <button className="project-open" aria-label={`Open ${p.name}`} onClick={() => onOpen(p.id)}>
        <Thumb blob={p.thumbnail} />
      </button>
      <div className="project-info">
        {renaming ? (
          <input
            className="field"
            aria-label="Project name"
            autoFocus
            defaultValue={p.name}
            onFocus={(e) => e.target.select()}
            onBlur={(e) => {
              setRenaming(false)
              if (e.target.value.trim() && e.target.value !== p.name) void renameProject(p.id, e.target.value)
            }}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = p.name
                e.currentTarget.blur()
              }
            }}
          />
        ) : (
          <button className="project-name" onClick={() => onOpen(p.id)} title={p.name}>
            {p.name}
            {isOpen && <span className="badge">Open</span>}
          </button>
        )}
        <div className="project-meta" title={details.join(' · ')}>
          {details.join(' · ')}
        </div>
        <div className="project-meta">Edited {timeAgo(p.updatedAt)}</div>
      </div>
      <div className="project-actions" ref={menuRef}>
        <button className="btn" aria-label={`Actions for ${p.name}`} aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <MoreHorizontal size={16} />
        </button>
        {menu && (
          <div className="menu" role="menu">
            <button role="menuitem" onClick={() => (setMenu(false), setRenaming(true))}>
              <Pencil size={14} /> Rename
            </button>
            <button role="menuitem" onClick={() => (setMenu(false), void duplicateProject(p.id))}>
              <Copy size={14} /> Duplicate
            </button>
            <button
              role="menuitem"
              className="danger"
              onClick={() => {
                setMenu(false)
                if (confirm(`Delete “${p.name}”? This can't be undone.`)) void deleteProject(p.id)
              }}
            >
              <Trash2 size={14} /> Delete
            </button>
          </div>
        )}
      </div>
    </li>
  )
}

export function ProjectList({
  projects,
  onOpen,
  limit,
}: {
  projects: ProjectSummary[]
  onOpen: (id: string) => void
  limit?: number
}) {
  return (
    <ul className="project-grid">
      {projects.slice(0, limit).map((p) => (
        <ProjectCard key={p.id} p={p} onOpen={onOpen} />
      ))}
    </ul>
  )
}

export function ProjectsDialog({
  open,
  onClose,
  onOpenProject,
  onNew,
  onImport,
}: {
  open: boolean
  onClose: () => void
  onOpenProject: (id: string) => void
  onNew: () => void
  onImport: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const projects = useProjects()
  const [query, setQuery] = useState('')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      setQuery('')
      d.showModal()
    } else if (!open && d.open) d.close()
  }, [open])

  const q = query.trim().toLowerCase()
  const shown = projects?.filter((p) => !q || p.name.toLowerCase().includes(q) || p.videoName?.toLowerCase().includes(q))

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-label="Projects"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="dialog-head">
        <h2>Projects</h2>
        <span className="spacer" />
        <button className="btn outline" onClick={onImport}>
          <FileUp size={15} /> Import file
        </button>
        <button className="btn primary" onClick={onNew}>
          <Plus size={15} /> New project
        </button>
        <button className="btn" aria-label="Close" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      {!!projects?.length && (
        <label className="search">
          <Search size={14} />
          <input
            className="field"
            placeholder="Search projects"
            aria-label="Search projects"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      <div className="dialog-body">
        {projects && !projects.length && (
          <p className="muted">No projects yet. Open a video to start one. Projects are saved in this browser.</p>
        )}
        {shown && !!projects?.length && !shown.length && <p className="muted">No projects match “{query}”.</p>}
        {shown && <ProjectList projects={shown} onOpen={onOpenProject} />}
      </div>
    </dialog>
  )
}
