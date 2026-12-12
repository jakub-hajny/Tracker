import { Copy, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { fit, FIT_MODELS, type FitModel, type FitResult } from '../core/fit'
import { formatNumber, type Variable } from '../core/kinematics'
import { useStore } from '../state/store'
import { useVariables, type TrackData } from './useKinematics'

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

/** Tick labels with just enough decimals to tell neighbouring ticks apart. */
function tickLabel(v: number, ticks: number[]): string {
  const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 0
  if (!step || Math.abs(v) >= 1e5 || step < 1e-4) return formatNumber(v, 3)
  // As many decimals as the step itself needs: 0.25 → 2, 0.002 → 3.
  let decimals = 0
  while (decimals < 8 && Math.abs(step * 10 ** decimals - Math.round(step * 10 ** decimals)) > 1e-6) decimals++
  return Number(v.toFixed(decimals)).toString()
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
  // Don't zoom into rounding noise: a quantity constant to 0.1% (say, conserved energy) plots flat.
  const minSpan = Math.max(Math.abs(lo), Math.abs(hi)) * 1e-3
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2
    lo = mid - minSpan / 2
    hi = mid + minSpan / 2
  }
  const pad = (hi - lo) * 0.06
  return [lo - pad, hi + pad]
}

interface Drag {
  pointerId: number
  startX: number
  currentX: number
  moved: boolean
}

export function Plot({ data, initialY }: { data: TrackData[]; initialY: Variable }) {
  const frame = useStore((s) => s.frame)
  const units = useStore((s) => s.project.calibration.units)
  const activeTrackId = useStore((s) => s.activeTrackId)
  const variables = useVariables()
  const [xChoice, setXVar] = useState<Variable>('t')
  const [yChoice, setYVar] = useState<Variable>(initialY)
  // A deleted or renamed data function falls back to the defaults.
  const xVar = variables.some((v) => v.key === xChoice) ? xChoice : 't'
  const yVar = variables.some((v) => v.key === yChoice) ? yChoice : initialY
  const [model, setModel] = useState<FitModel | null>(null)
  /** Fit only points with x in this range (plot x units). */
  const [range, setRange] = useState<[number, number] | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(360)
  const setX = (v: Variable) => (setXVar(v), setRange(null))
  const setY = (v: Variable) => (setYVar(v), setRange(null))

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [])

  const series = data.map(({ track, rows }) => ({
    track,
    pts: rows.map((r) => ({ frame: r.frame, x: r[xVar] ?? null, y: r[yVar] ?? null })),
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

  const yTicks = niceTicks(y0, y1)
  const xTicks = niceTicks(x0, x1, Math.max(2, Math.floor(iw / 60)))
  const fromSx = (px: number) => x0 + ((px - PAD.l) / iw) * (x1 - x0)
  const unitOf = (v: Variable) => variables.find((x) => x.key === v)?.unit(units) ?? ''
  const labelOf = (v: Variable) => variables.find((x) => x.key === v)?.label ?? v

  // Fit the active track (or the only one) over the selected range.
  const target = series.find((s) => s.track.id === activeTrackId) ?? (series.length === 1 ? series[0] : null)
  const fitPts = (target?.pts ?? []).filter(
    (p): p is { frame: number; x: number; y: number } =>
      p.x !== null && p.y !== null && (!range || (p.x >= range[0] && p.x <= range[1])),
  )
  let result: FitResult | null = null
  if (model && fitPts.length) {
    result = fit(
      model,
      fitPts.map((p) => p.x),
      fitPts.map((p) => p.y),
      { x: unitOf(xVar), y: unitOf(yVar) },
    )
  }
  const spec = FIT_MODELS.find((m) => m.key === model)
  const formula = spec?.formula(labelOf(yVar), labelOf(xVar))

  let curve = ''
  if (result) {
    const xs = fitPts.map((p) => p.x)
    const lo = Math.max(x0, Math.min(...xs))
    const hi = Math.min(x1, Math.max(...xs))
    const steps = 160
    let pen = false
    for (let i = 0; i <= steps; i++) {
      const xv = lo + ((hi - lo) * i) / steps
      const yv = result.f(xv)
      // Lift the pen where the curve leaves the plot, e.g. an exponential shooting off.
      const inside = Number.isFinite(yv) && yv > y0 - (y1 - y0) && yv < y1 + (y1 - y0)
      if (!inside) {
        pen = false
        continue
      }
      curve += `${pen ? 'L' : 'M'}${sx(xv).toFixed(1)} ${sy(yv).toFixed(1)}`
      pen = true
    }
  }

  function localX(e: ReactPointerEvent<SVGSVGElement>) {
    return e.clientX - e.currentTarget.getBoundingClientRect().left
  }

  function onPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const x = localX(e)
    setDrag({ pointerId: e.pointerId, startX: x, currentX: x, moved: false })
  }

  function onPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    if (!drag || drag.pointerId !== e.pointerId) return
    const x = localX(e)
    setDrag({ ...drag, currentX: x, moved: drag.moved || Math.abs(x - drag.startX) > 4 })
  }

  function onPointerUp(e: ReactPointerEvent<SVGSVGElement>) {
    if (!drag || drag.pointerId !== e.pointerId) return
    setDrag(null)
    if (drag.moved) {
      // Dragging across the plot picks the range to fit.
      const a = fromSx(Math.max(PAD.l, Math.min(PAD.l + iw, drag.startX)))
      const b = fromSx(Math.max(PAD.l, Math.min(PAD.l + iw, drag.currentX)))
      setRange([Math.min(a, b), Math.max(a, b)])
      if (!model) setModel('linear')
      return
    }
    // A click jumps to the nearest point's frame.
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

  const band = drag?.moved
    ? [Math.min(drag.startX, drag.currentX), Math.max(drag.startX, drag.currentX)]
    : range
      ? [sx(Math.max(x0, range[0])), sx(Math.min(x1, range[1]))]
      : null

  function copyFit() {
    if (!result || !formula) return
    const lines = [
      formula,
      ...result.params.map((p) => `${p.name} = ${p.value}${p.unit ? ` ${p.unit}` : ''}`),
      `R² = ${result.r2}`,
      `n = ${result.n}`,
    ]
    void navigator.clipboard?.writeText(lines.join('\n'))
  }
  const options = variables.map((v) => (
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
        <span className="muted">{unitOf(yVar) && `(${unitOf(yVar)})`} vs</span>
        <select className="field" aria-label="X variable" value={xVar} onChange={(e) => setX(e.target.value as Variable)}>
          {options}
        </select>
        {unitOf(xVar) && <span className="muted">({unitOf(xVar)})</span>}
        <span className="spacer" />
        <select
          className="field"
          aria-label="Fit"
          value={model ?? ''}
          onChange={(e) => setModel((e.target.value || null) as FitModel | null)}
        >
          <option value="">No fit</option>
          {FIT_MODELS.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
      <svg
        height={HEIGHT}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        role="img"
        aria-label={`${yVar} versus ${xVar}`}
      >
        <defs>
          <clipPath id={`plot-area-${initialY}`}>
            <rect x={PAD.l} y={PAD.t} width={iw} height={ih} />
          </clipPath>
        </defs>
        {band && (
          <rect className="fit-range" x={band[0]} y={PAD.t} width={Math.max(1, band[1] - band[0])} height={ih} />
        )}
        <g className="axis">
          {yTicks.map((v) => (
            <g key={`y${v}`}>
              <line className={v === 0 ? 'zero' : 'gridline'} x1={PAD.l} x2={PAD.l + iw} y1={sy(v)} y2={sy(v)} />
              <text x={PAD.l - 6} y={sy(v) + 3} textAnchor="end">
                {tickLabel(v, yTicks)}
              </text>
            </g>
          ))}
          {xTicks.map((v) => (
            <g key={`x${v}`}>
              <line className={v === 0 ? 'zero' : 'gridline'} y1={PAD.t} y2={PAD.t + ih} x1={sx(v)} x2={sx(v)} />
              <text x={sx(v)} y={HEIGHT - 6} textAnchor="middle">
                {tickLabel(v, xTicks)}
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
              {/* With a fit shown, the fitted track is drawn as points so the curve stands out. */}
              {!(curve && track.id === target?.track.id) && (
                <path d={d} fill="none" stroke={track.color} strokeWidth={1.5} strokeLinejoin="round" />
              )}
              {pts.map((p) =>
                p.x === null || p.y === null ? null : (
                  <circle
                    key={p.frame}
                    cx={sx(p.x)}
                    cy={sy(p.y)}
                    r={curve && track.id === target?.track.id ? 2.5 : 2}
                    fill={track.color}
                  />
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
        {curve && (
          <path
            className="fit-curve"
            d={curve}
            clipPath={`url(#plot-area-${initialY})`}
            data-testid="fit-curve"
          />
        )}
        {!valid.length && (
          <text x={PAD.l + iw / 2} y={PAD.t + ih / 2} textAnchor="middle" fill="var(--text-3)" fontSize={12}>
            {data.length ? 'Mark at least 3 frames to see velocity and acceleration' : 'No tracks yet'}
          </text>
        )}
      </svg>
      {model && (
        <div className="fit-readout" data-testid="fit-readout">
          {result ? (
            <>
              <div className="fit-formula">
                <span>{formula}</span>
                <span className="spacer" />
                {range && (
                  <button className="btn" title="Fit all points" onClick={() => setRange(null)}>
                    <X size={13} /> Range
                  </button>
                )}
                <button className="btn" title="Copy fit" aria-label="Copy fit" onClick={copyFit}>
                  <Copy size={13} />
                </button>
              </div>
              <div className="fit-params">
                {result.params.map((p) => (
                  <span key={p.name} data-param={p.name}>
                    <b>{p.name}</b> = {formatNumber(p.value, 4)}
                    {p.unit && <span className="muted"> {p.unit}</span>}
                  </span>
                ))}
                <span className="muted" data-param="r2">
                  R² = {result.r2.toFixed(5)}
                </span>
                <span className="muted">n = {result.n}</span>
              </div>
            </>
          ) : (
            <span className="muted">
              {!target
                ? 'Select a track to fit.'
                : `${spec!.label} fit needs at least ${spec!.minPoints} points${range ? ' in the selected range' : ''}.`}
              {range && (
                <button className="btn" onClick={() => setRange(null)}>
                  Fit all points
                </button>
              )}
            </span>
          )}
          {!range && result && <div className="hint">Drag across the plot to fit part of the data.</div>}
        </div>
      )}
    </div>
  )
}
