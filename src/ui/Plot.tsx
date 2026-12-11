import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { formatNumber, VARIABLES, type Variable } from '../core/kinematics'
import { useStore } from '../state/store'
import type { TrackData } from './useKinematics'

const HEIGHT = 170
const PAD = { l: 44, r: 10, t: 8, b: 22 }

/** ~5 round tick values spanning [lo, hi]. */
function niceTicks(lo: number, hi: number, count = 5): number[] {
  const span = hi - lo || 1
  const raw = span / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!
  const ticks: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v)
  return ticks
}

function extent(values: number[]): [number, number] {
  if (!values.length) return [0, 1]
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (lo === hi) {
    const d = Math.abs(lo) * 0.1 || 1
    lo -= d
    hi += d
  }
  const pad = (hi - lo) * 0.06
  return [lo - pad, hi + pad]
}

export function Plot({ data, initialY }: { data: TrackData[]; initialY: Variable }) {
  const frame = useStore((s) => s.frame)
  const units = useStore((s) => s.project.calibration.units)
  const [xVar, setX] = useState<Variable>('t')
  const [yVar, setY] = useState<Variable>(initialY)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(360)

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [])

  const series = data.map(({ track, rows }) => ({
    track,
    pts: rows.map((r) => ({ frame: r.frame, x: r[xVar], y: r[yVar] })),
  }))
  const valid = series.flatMap((s) => s.pts.filter((p) => p.x !== null && p.y !== null)) as {
    frame: number
    x: number
    y: number
  }[]
  const [x0, x1] = extent(valid.map((p) => p.x))
  const [y0, y1] = extent(valid.map((p) => p.y))
  const iw = Math.max(10, width - PAD.l - PAD.r)
  const ih = HEIGHT - PAD.t - PAD.b
  const sx = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * iw
  const sy = (v: number) => PAD.t + (1 - (v - y0) / (y1 - y0)) * ih

  function onPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    let best: { frame: number; d: number } | null = null
    for (const p of valid) {
      const d = Math.hypot(sx(p.x) - mx, sy(p.y) - my)
      if (!best || d < best.d) best = { frame: p.frame, d }
    }
    if (best && best.d < 30) useStore.getState().setFrame(best.frame)
  }

  const unitOf = (v: Variable) => VARIABLES.find((x) => x.key === v)!.unit(units)
  const options = VARIABLES.map((v) => (
    <option key={v.key} value={v.key}>
      {v.label}
    </option>
  ))

  return (
    <div className="plot" ref={ref}>
      <div className="plot-head">
        <select className="field" aria-label="Y variable" value={yVar} onChange={(e) => setY(e.target.value as Variable)}>
          {options}
        </select>
        <span className="muted">({unitOf(yVar)}) vs</span>
        <select className="field" aria-label="X variable" value={xVar} onChange={(e) => setX(e.target.value as Variable)}>
          {options}
        </select>
        <span className="muted">({unitOf(xVar)})</span>
      </div>
      <svg height={HEIGHT} onPointerDown={onPointerDown} role="img" aria-label={`${yVar} versus ${xVar}`}>
        <g className="axis">
          {niceTicks(y0, y1).map((v) => (
            <g key={`y${v}`}>
              <line className={v === 0 ? 'zero' : 'gridline'} x1={PAD.l} x2={PAD.l + iw} y1={sy(v)} y2={sy(v)} />
              <text x={PAD.l - 6} y={sy(v) + 3} textAnchor="end">
                {formatNumber(v, 3)}
              </text>
            </g>
          ))}
          {niceTicks(x0, x1, Math.max(2, Math.floor(iw / 60))).map((v) => (
            <g key={`x${v}`}>
              <line className={v === 0 ? 'zero' : 'gridline'} y1={PAD.t} y2={PAD.t + ih} x1={sx(v)} x2={sx(v)} />
              <text x={sx(v)} y={HEIGHT - 6} textAnchor="middle">
                {formatNumber(v, 3)}
              </text>
            </g>
          ))}
        </g>
        {series.map(({ track, pts }) => {
          // Break the line wherever a value is missing.
          let d = ''
          let pen = false
          for (const p of pts) {
            if (p.x === null || p.y === null) {
              pen = false
              continue
            }
            d += `${pen ? 'L' : 'M'}${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`
            pen = true
          }
          const current = pts.find((p) => p.frame === frame && p.x !== null && p.y !== null)
          return (
            <g key={track.id}>
              <path d={d} fill="none" stroke={track.color} strokeWidth={1.5} strokeLinejoin="round" />
              {pts.map((p) =>
                p.x === null || p.y === null ? null : (
                  <circle key={p.frame} cx={sx(p.x)} cy={sy(p.y)} r={2} fill={track.color} />
                ),
              )}
              {current && (
                <circle
                  cx={sx(current.x!)}
                  cy={sy(current.y!)}
                  r={5}
                  fill="var(--surface)"
                  stroke={track.color}
                  strokeWidth={2}
                />
              )}
            </g>
          )
        })}
        {!valid.length && (
          <text x={PAD.l + iw / 2} y={PAD.t + ih / 2} textAnchor="middle" fill="var(--text-3)" fontSize={12}>
            {data.length ? 'Mark at least 3 frames to see velocity and acceleration' : 'No tracks yet'}
          </text>
        )}
      </svg>
    </div>
  )
}
