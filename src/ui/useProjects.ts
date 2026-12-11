import { useEffect, useState } from 'react'
import { listProjects, onLibraryChange, type ProjectSummary } from '../state/persist'

/** The library's projects, newest first; null while loading. */
export function useProjects(): ProjectSummary[] | null {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  useEffect(() => {
    let alive = true
    const refresh = () => void listProjects().then((p) => alive && setProjects(p))
    refresh()
    const off = onLibraryChange(refresh)
    return () => {
      alive = false
      off()
    }
  }, [])
  return projects
}
