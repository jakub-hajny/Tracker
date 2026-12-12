import { Download } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { formatNumber, toCSV } from '../core/kinematics'
import { downloadText } from '../state/persist'
import { useStore } from '../state/store'
import { useVariables, type TrackData } from './useKinematics'

export function DataTable({ data }: { data: TrackData | null }) {
  const frame = useStore((s) => s.frame)
  const units = useStore((s) => s.project.calibration.units)
  const projectName = useStore((s) => s.project.name)
  const variables = useVariables()
  const bodyRef = useRef<HTMLTableSectionElement>(null)

  useEffect(() => {
    bodyRef.current?.querySelector('tr.current')?.scrollIntoView({ block: 'nearest' })
  }, [frame, data])

  if (!data) return <p className="muted" style={{ padding: '0 12px' }}>Select a track to see its data.</p>
  const { track, rows } = data
  const marked = rows.filter((r) => r.x !== null)

  return (
    <>
      <h3 style={{ padding: '0 12px' }}>
        <span className="swatch" style={{ background: track.color }} />
        {track.name}
        <span className="spacer" />
        <button
          className="btn"
          disabled={!marked.length}
          onClick={() => downloadText(`${projectName} - ${track.name}.csv`, toCSV(rows, units, variables), 'text/csv')}
        >
          <Download size={14} /> CSV
        </button>
      </h3>
      <div className="table-wrap">
        <table className="data" data-testid="data-table">
          <thead>
            <tr>
              <th>frame</th>
              {variables.map((v) => (
                <th key={v.key}>
                  {v.label}
                  <small>{v.unit(units)}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {rows.map((r) => (
              <tr
                key={r.frame}
                className={r.frame === frame ? 'current' : ''}
                onClick={() => useStore.getState().setFrame(r.frame)}
              >
                <td>{r.frame}</td>
                {variables.map((v) => {
                  const value = r[v.key] ?? null
                  return (
                    <td key={v.key} data-var={v.key} className={value === null ? 'missing' : ''}>
                      {value === null ? '—' : formatNumber(value)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
