import { FolderOpen, Maximize, Sparkles, ZoomIn, ZoomOut } from 'lucide-react'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { screenAngle } from '../core/coords'
import type { KinematicRow } from '../core/kinematics'
import { clipFrames, type Calibration, type Vec2 } from '../core/project'
import { autoVectorScale, worldVectorToImage } from '../core/vectors'
import { useStore } from '../state/store'
import { useKinematics } from './useKinematics'

type DragKind = 'stickA' | 'stickB' | 'stick' | 'origin' | 'axis' | 'point' | 'pan'

interface Drag {
  kind: DragKind
  start: { x: number; y: number }
  startImage: Vec2
  snapshot: { a: Vec2; b: Vec2; vx: number; vy: number }
  trackId?: string
  frame?: number
  moved: boolean
  pointerId: number
}

interface View {
  scale: number
  x: number
  y: number
}

function fitView(w: number, h: number, vw: number, vh: number): View {
  if (!vw || !w) return { scale: 1, x: 0, y: 0 }
  const scale = Math.min(w / vw, h / vh) * 0.96
  return { scale, x: (w - vw * scale) / 2, y: (h - vh * scale) / 2 }
}

const MOVE_THRESHOLD = 4
const MIN_SCALE = 0.05
const MAX_SCALE = 32

export function Viewer({ onOpen, onSample, home }: { onOpen: () => void; onSample: () => void; home?: ReactNode }) {
  const video = useStore((s) => s.video)
  const frame = useStore((s) => s.frame)
  const project = useStore((s) => s.project)
  const tool = useStore((s) => s.tool)
  const show = useStore((s) => s.show)
  const selection = useStore((s) => s.selection)
  const activeTrackId = useStore((s) => s.activeTrackId)
  const autotrack = useStore((s) => s.autotrack)

  const containerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const spaceRef = useRef(false)
  const [size, setSize] = useState({ w: 0, h: 0 })
  // null = fitted to the viewport, until the user zooms or pans.
  const [manual, setManual] = useState<View | null>(null)
  const [panning, setPanning] = useState(false)

  const vw = video?.info.width ?? 0
  const vh = video?.info.height ?? 0

  useLayoutEffect(() => {
    const el = containerRef.current!
    const ro = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const [prevVideo, setPrevVideo] = useState(video)
  if (video !== prevVideo) {
    setPrevVideo(video)
    setManual(null)
  }
  const view = manual ?? fitView(size.w, size.h, vw, vh)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!video || !canvas) return
    if (canvas.width !== vw || canvas.height !== vh) {
      canvas.width = vw
      canvas.height = vh
    }
    let current = true
    // A background request (thumbnail, autotrack) can supersede ours; ask again while still on screen.
    const draw = (attempt: number) =>
      video.getFrame(frame).then((bmp) => {
        if (!current) return
        if (bmp) canvas.getContext('2d')!.drawImage(bmp, 0, 0)
        else if (attempt < 3) void draw(attempt + 1)
      })
    void draw(0)
    return () => {
      current = false
    }
  }, [video, frame, vw, vh])

  function zoomAt(factor: number, cx: number, cy: number) {
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, view.scale * factor))
    const k = scale / view.scale
    setManual({ scale, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k })
  }
  const zoomRef = useRef(zoomAt)
  useEffect(() => {
    zoomRef.current = zoomAt
  })

  useEffect(() => {
    const el = containerRef.current!
    const onWheel = (e: WheelEvent) => {
      if (!useStore.getState().video) return
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      zoomRef.current(Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - rect.left, e.clientY - rect.top)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) spaceRef.current = e.type === 'keydown'
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
    }
  }, [])

  function toImage(clientX: number, clientY: number): Vec2 {
    const rect = stageRef.current!.getBoundingClientRect()
    return { x: (clientX - rect.left) / view.scale, y: (clientY - rect.top) / view.scale }
  }

  function onPointerDown(e: ReactPointerEvent) {
    if (!video || (e.button !== 0 && e.button !== 1)) return
    const target = (e.target as Element).closest<SVGElement>('[data-handle]')
    const handle = target?.dataset.handle as DragKind | undefined
    const pan = e.button === 1 || spaceRef.current || !handle
    const { calibration } = useStore.getState().project
    dragRef.current = {
      kind: pan ? 'pan' : handle!,
      start: { x: e.clientX, y: e.clientY },
      startImage: toImage(e.clientX, e.clientY),
      snapshot: { a: calibration.stick.a, b: calibration.stick.b, vx: view.x, vy: view.y },
      trackId: target?.dataset.track,
      frame: target?.dataset.frame ? Number(target.dataset.frame) : undefined,
      moved: false,
      pointerId: e.pointerId,
    }
    containerRef.current!.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: ReactPointerEvent) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y) < MOVE_THRESHOLD) return
      drag.moved = true
      if (drag.kind === 'pan') setPanning(true)
      else useStore.getState().beginGesture()
    }
    const store = useStore.getState()
    const p = toImage(e.clientX, e.clientY)
    const edit = (fn: Parameters<typeof store.edit>[0]) => store.edit(fn, { record: false })
    const withCal = (patch: Partial<typeof project.calibration>) =>
      edit((pr) => ({ ...pr, calibration: { ...pr.calibration, ...patch } }))
    const stick = store.project.calibration.stick

    switch (drag.kind) {
      case 'pan':
        setManual({
          scale: view.scale,
          x: drag.snapshot.vx + e.clientX - drag.start.x,
          y: drag.snapshot.vy + e.clientY - drag.start.y,
        })
        break
      case 'stickA':
        withCal({ stick: { ...stick, a: p } })
        break
      case 'stickB':
        withCal({ stick: { ...stick, b: p } })
        break
      case 'stick': {
        const dx = p.x - drag.startImage.x
        const dy = p.y - drag.startImage.y
        const { a, b } = drag.snapshot
        withCal({ stick: { ...stick, a: { x: a.x + dx, y: a.y + dy }, b: { x: b.x + dx, y: b.y + dy } } })
        break
      }
      case 'origin':
        withCal({ origin: p })
        break
      case 'axis': {
        let angle = screenAngle(store.project.calibration.origin, p)
        const snap = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2)
        if (Math.abs(angle - snap) < (2 * Math.PI) / 180) angle = snap
        if (Object.is(angle, -0)) angle = 0
        withCal({ angle })
        break
      }
      case 'point':
        store.setPoint(drag.trackId!, drag.frame!, p, { record: false })
        break
    }
  }

  function onPointerUp(e: ReactPointerEvent) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null
    setPanning(false)
    if (drag.moved) return
    const store = useStore.getState()
    if (drag.kind === 'point') {
      store.select({ trackId: drag.trackId!, frame: drag.frame! })
      store.setActiveTrack(drag.trackId!)
      if (drag.frame !== store.frame) store.setFrame(drag.frame!)
    } else if (drag.kind === 'pan' && e.button === 0 && !spaceRef.current) {
      if (store.tool === 'mark') store.mark(drag.startImage)
      else store.select(null)
    }
  }

  const k = 1 / view.scale // image px per screen px, keeps overlay sizes constant on screen
  const cal = project.calibration
  const frames = clipFrames(project.clip)
  const activeTrack = project.tracks.find((t) => t.id === activeTrackId)

  return (
    <div
      ref={containerRef}
      className={`viewer ${tool === 'mark' ? 'mark' : ''} ${panning ? 'panning' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => {
        if (!(e.target as Element).closest('[data-handle], input')) setManual(null)
      }}
    >
      {!video && (
        <div className="empty">
          <div className="dropzone">
            <h2>{project.video ? `Open “${project.video.name}” to continue` : 'Analyze motion in a video'}</h2>
            <p>Drop a video here, or open one from your device. MP4 and MOV from phones and cameras work best.</p>
            <div className="row">
              <button className="btn primary" onClick={onOpen}>
                <FolderOpen size={16} /> Open video
              </button>
              <button className="btn outline" onClick={onSample}>
                <Sparkles size={16} /> Try a sample
              </button>
            </div>
          </div>
          {home}
        </div>
      )}

      {video && (
        <div
          ref={stageRef}
          className="stage"
          style={{ width: vw * view.scale, height: vh * view.scale, transform: `translate(${view.x}px, ${view.y}px)` }}
        >
          <canvas ref={canvasRef} data-testid="frame-canvas" className={view.scale > 2 ? 'pixelated' : ''} />
          <svg viewBox={`0 0 ${vw} ${vh}`}>
            {show.axes && <Axes origin={cal.origin} angle={cal.angle} k={k} size={vw + vh} />}
            {show.stick && <Stick a={cal.stick.a} b={cal.stick.b} k={k} />}
            {(show.velocity || show.acceleration) && (
              <Vectors cal={cal} frame={frame} k={k} diagonal={Math.hypot(vw, vh)} />
            )}
            {project.tracks.map((track) => {
              const isActive = track.id === activeTrackId
              return (
                <g key={track.id} style={{ pointerEvents: tool === 'mark' ? 'none' : undefined }}>
                  {show.trails &&
                    frames.map((f) => {
                      const p = track.points[f]
                      if (!p || f === frame) return null
                      return (
                        <circle
                          key={f}
                          data-handle="point"
                          data-track={track.id}
                          data-frame={f}
                          cx={p.x}
                          cy={p.y}
                          r={(isActive ? 3 : 2.5) * k}
                          fill={track.color}
                          stroke="#fff"
                          strokeWidth={0.75 * k}
                          opacity={isActive ? 0.95 : 0.6}
                        />
                      )
                    })}
                  {track.points[frame] && (
                    <PointMarker
                      p={track.points[frame]}
                      color={track.color}
                      k={k}
                      trackId={track.id}
                      frame={frame}
                      selected={selection?.trackId === track.id && selection.frame === frame}
                    />
                  )}
                </g>
              )
            })}
          </svg>
          {show.stick && <StickLabel scale={view.scale} />}
        </div>
      )}

      {video && autotrack.running && (
        <div className="viewer-hint">
          Autotracking <b style={{ color: activeTrack?.color }}>{activeTrack?.name}</b> · frame {frame}
          {autotrack.score !== null && ` · match ${autotrack.score.toFixed(2)}`} · Esc to stop
        </div>
      )}

      {video && tool === 'mark' && !autotrack.running && (
        <div className="viewer-hint">
          {activeTrack ? (
            <>
              Click to mark <b style={{ color: activeTrack.color }}>{activeTrack.name}</b> in frame {frame}
            </>
          ) : (
            'Add a track to start marking'
          )}
        </div>
      )}

      {video && (
        <div className="viewer-hud" onPointerDown={(e) => e.stopPropagation()}>
          <button className="btn" title="Zoom out" onClick={() => zoomAt(1 / 1.25, size.w / 2, size.h / 2)}>
            <ZoomOut size={16} />
          </button>
          <button className="btn" title="Zoom in" onClick={() => zoomAt(1.25, size.w / 2, size.h / 2)}>
            <ZoomIn size={16} />
          </button>
          <button className="btn" title="Fit (double-click)" onClick={() => setManual(null)}>
            <Maximize size={16} />
          </button>
        </div>
      )}
    </div>
  )
}

type VectorKind = 'velocity' | 'acceleration'

const VECTOR_PARTS: Record<VectorKind, { x: 'vx' | 'ax'; y: 'vy' | 'ay'; mag: 'v' | 'a'; label: string }> = {
  velocity: { x: 'vx', y: 'vy', mag: 'v', label: 'v' },
  acceleration: { x: 'ax', y: 'ay', mag: 'a', label: 'a' },
}

/** Velocity and acceleration arrows on the tracked points, sized automatically per kind. */
function Vectors({ cal, frame, k, diagonal }: { cal: Calibration; frame: number; k: number; diagonal: number }) {
  const data = useKinematics()
  const show = useStore((s) => s.show)
  const length = useStore((s) => s.vectorLength)
  const kinds = (['velocity', 'acceleration'] as const).filter((kind) => show[kind])

  return (
    <g className="vectors" pointerEvents="none">
      {kinds.map((kind) => {
        const part = VECTOR_PARTS[kind]
        const mags = data.flatMap(({ rows }) => rows.map((r) => r[part.mag]).filter((m): m is number => m !== null))
        const auto = autoVectorScale(mags, cal, diagonal)
        if (auto === null) return null
        const seconds = auto * length
        return data.map(({ track, rows }) => {
          const shown = show.vectorsEverywhere ? rows : rows.filter((r) => r.frame === frame)
          return shown.map((r) => (
            <VectorArrow
              key={`${kind}-${track.id}-${r.frame}`}
              kind={kind}
              row={r}
              tail={track.points[r.frame]}
              cal={cal}
              seconds={seconds}
              color={track.color}
              k={k}
              faint={show.vectorsEverywhere && r.frame !== frame}
            />
          ))
        })
      })}
    </g>
  )
}

function VectorArrow(props: {
  kind: VectorKind
  row: KinematicRow
  tail: Vec2 | undefined
  cal: Calibration
  seconds: number
  color: string
  k: number
  faint: boolean
}) {
  const { kind, row, tail, cal, seconds, color, k, faint } = props
  const part = VECTOR_PARTS[kind]
  const vx = row[part.x]
  const vy = row[part.y]
  if (!tail || vx === null || vy === null) return null
  const d = worldVectorToImage(cal, { x: vx, y: vy }, seconds)
  const len = Math.hypot(d.x, d.y)
  if (len < 0.5 * k) return null
  const ux = d.x / len
  const uy = d.y / len
  const tip = { x: tail.x + d.x, y: tail.y + d.y }
  // Head stays a constant size on screen, but never longer than half the arrow.
  const head = Math.min((faint ? 7 : 10) * k, len * 0.5)
  const w = head * 0.5
  const base = { x: tip.x - ux * head, y: tip.y - uy * head }
  const stroke = (faint ? 1.5 : 2.25) * k
  const accel = kind === 'acceleration'
  return (
    <g opacity={faint ? 0.75 : 1} data-vector={kind} data-frame={row.frame}>
      <line
        x1={tail.x}
        y1={tail.y}
        x2={base.x}
        y2={base.y}
        stroke="#000"
        strokeOpacity={0.45}
        strokeWidth={stroke + 2 * k}
        strokeLinecap="round"
      />
      <line
        x1={tail.x}
        y1={tail.y}
        x2={base.x}
        y2={base.y}
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={accel ? `${4 * k} ${2.5 * k}` : undefined}
      />
      <path
        d={`M${tip.x} ${tip.y}L${base.x - uy * w} ${base.y + ux * w}L${base.x + uy * w} ${base.y - ux * w}Z`}
        fill={accel ? '#fff' : color}
        stroke={accel ? color : '#000'}
        strokeOpacity={accel ? 1 : 0.45}
        strokeWidth={(accel ? 1.75 : 1) * k}
        strokeLinejoin="round"
      />
      {!faint && (
        <text
          x={tip.x + ux * 6 * k + uy * 6 * k}
          y={tip.y + uy * 6 * k - ux * 6 * k}
          fill={color}
          stroke="#000"
          strokeOpacity={0.6}
          strokeWidth={3 * k}
          paintOrder="stroke"
          fontSize={14 * k}
          fontStyle="italic"
          fontWeight={600}
          textAnchor="middle"
          dominantBaseline="middle"
        >
          {part.label}
        </text>
      )}
    </g>
  )
}

function Handle({ kind, p, k, color }: { kind: DragKind; p: Vec2; k: number; color: string }) {
  return (
    <g className="handle" data-handle={kind}>
      <circle cx={p.x} cy={p.y} r={11 * k} fill="transparent" />
      <circle cx={p.x} cy={p.y} r={4.5 * k} fill={color} stroke="#000" strokeOpacity={0.5} strokeWidth={1 * k} />
    </g>
  )
}

function Axes({ origin, angle, k, size }: { origin: Vec2; angle: number; k: number; size: number }) {
  const ux = { x: Math.cos(angle), y: -Math.sin(angle) }
  const uy = { x: -Math.sin(angle), y: -Math.cos(angle) }
  const L = size * 2
  const color = 'var(--overlay-axes)'
  const rot = { x: origin.x + ux.x * 80 * k, y: origin.y + ux.y * 80 * k }
  const label = (u: Vec2, d: number) => ({ x: origin.x + u.x * d * k, y: origin.y + u.y * d * k })
  const xl = label(ux, 100)
  const yl = label(uy, 40)
  return (
    <g>
      <line
        x1={origin.x - ux.x * L}
        y1={origin.y - ux.y * L}
        x2={origin.x + ux.x * L}
        y2={origin.y + ux.y * L}
        stroke={color}
        strokeWidth={1.25 * k}
      />
      <line
        x1={origin.x - uy.x * L}
        y1={origin.y - uy.y * L}
        x2={origin.x + uy.x * L}
        y2={origin.y + uy.y * L}
        stroke={color}
        strokeWidth={1.25 * k}
      />
      <text x={xl.x} y={xl.y - 6 * k} fill={color} fontSize={13 * k} fontStyle="italic" textAnchor="middle">
        x
      </text>
      <text x={yl.x + 8 * k} y={yl.y} fill={color} fontSize={13 * k} fontStyle="italic">
        y
      </text>
      <Handle kind="axis" p={rot} k={k} color={color} />
      <Handle kind="origin" p={origin} k={k} color={color} />
    </g>
  )
}

function Stick({ a, b, k }: { a: Vec2; b: Vec2; k: number }) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const n = { x: (-(b.y - a.y) / len) * 8 * k, y: ((b.x - a.x) / len) * 8 * k }
  const color = 'var(--overlay-stick)'
  return (
    <g>
      <g className="handle" data-handle="stick">
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={12 * k} />
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={2 * k} />
      </g>
      {[a, b].map((p, i) => (
        <line key={i} x1={p.x - n.x} y1={p.y - n.y} x2={p.x + n.x} y2={p.y + n.y} stroke={color} strokeWidth={2 * k} />
      ))}
      <Handle kind="stickA" p={a} k={k} color={color} />
      <Handle kind="stickB" p={b} k={k} color={color} />
    </g>
  )
}

function StickLabel({ scale }: { scale: number }) {
  const stick = useStore((s) => s.project.calibration.stick)
  const units = useStore((s) => s.project.calibration.units)
  const [text, setText] = useState(String(stick.length))
  const [prevLength, setPrevLength] = useState(stick.length)
  if (stick.length !== prevLength) {
    setPrevLength(stick.length)
    setText(String(stick.length))
  }

  function commit() {
    const v = Number(text)
    if (v > 0 && v !== stick.length) {
      useStore.getState().edit((p) => ({
        ...p,
        calibration: { ...p.calibration, stick: { ...p.calibration.stick, length: v } },
      }))
    } else setText(String(stick.length))
  }

  const mid = { x: ((stick.a.x + stick.b.x) / 2) * scale, y: ((stick.a.y + stick.b.y) / 2) * scale }
  return (
    <div className="stick-label" style={{ left: mid.x, top: mid.y }} onPointerDown={(e) => e.stopPropagation()}>
      <input
        aria-label="Calibration length"
        data-testid="stick-length"
        value={text}
        inputMode="decimal"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setText(String(stick.length))
            e.currentTarget.blur()
          }
          e.stopPropagation()
        }}
      />
      <span>{units}</span>
    </div>
  )
}

function PointMarker(props: { p: Vec2; color: string; k: number; trackId: string; frame: number; selected: boolean }) {
  const { p, color, k, trackId, frame, selected } = props
  const arm = 9 * k
  return (
    <g className="handle" data-handle="point" data-track={trackId} data-frame={frame}>
      <circle cx={p.x} cy={p.y} r={12 * k} fill="transparent" />
      {selected && <circle cx={p.x} cy={p.y} r={10 * k} fill="none" stroke="#fff" strokeWidth={1.5 * k} />}
      <circle cx={p.x} cy={p.y} r={5.5 * k} fill="none" stroke="#fff" strokeWidth={3.5 * k} opacity={0.85} />
      <circle cx={p.x} cy={p.y} r={5.5 * k} fill="none" stroke={color} strokeWidth={2 * k} />
      <path
        d={`M${p.x - arm} ${p.y}h${arm * 0.55}M${p.x + arm} ${p.y}h${-arm * 0.55}M${p.x} ${p.y - arm}v${arm * 0.55}M${p.x} ${p.y + arm}v${-arm * 0.55}`}
        stroke={color}
        strokeWidth={1.5 * k}
      />
    </g>
  )
}
