import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { defaultTemplateRadius } from '../core/autotrack'
import { pixelsPerUnit } from '../core/coords'
import { formatNumber, gravityIn, STANDARD_GRAVITY } from '../core/kinematics'
import { useStore } from '../state/store'
import { DataTable } from './DataTable'
import { NumberField } from './fields'
import { Plot } from './Plot'
import { useKinematics } from './useKinematics'

type Tab = 'analysis' | 'setup'

export function SidePanel() {
  const [tab, setTab] = useState<Tab>('analysis')
  return (
    <aside className="side">
      <div className="tabs" role="tablist">
        {(['analysis', 'setup'] as const).map((t) => (
          <button key={t} role="tab" className="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t === 'analysis' ? 'Analysis' : 'Setup'}
          </button>
        ))}
      </div>
      <div className="panel-body">{tab === 'analysis' ? <Analysis /> : <Setup />}</div>
    </aside>
  )
}

function Analysis() {
  const data = useKinematics()
  const activeTrackId = useStore((s) => s.activeTrackId)
  return (
    <>
      <div className="section" style={{ padding: '4px 0' }}>
        <Plot data={data} initialY="x" />
        <Plot data={data} initialY="y" />
      </div>
      <div className="section" style={{ padding: '12px 0 0', borderBottom: 'none' }}>
        <DataTable data={data.find((d) => d.track.id === activeTrackId) ?? null} />
      </div>
    </>
  )
}

function Setup() {
  const tracks = useStore((s) => s.project.tracks)
  const activeTrackId = useStore((s) => s.activeTrackId)
  const cal = useStore((s) => s.project.calibration)
  const gravity = useStore((s) => s.project.gravity ?? STANDARD_GRAVITY)
  const video = useStore((s) => s.video)
  const autotrack = useStore((s) => s.autotrack)
  const { setAutotrack, addTrack, updateTrack, removeTrack, setActiveTrack, edit } = useStore.getState()

  const setCal = (patch: Partial<typeof cal>) => edit((p) => ({ ...p, calibration: { ...p.calibration, ...patch } }))
  const degrees = Math.round(((cal.angle * 180) / Math.PI) * 100) / 100

  return (
    <>
      <div className="section">
        <h3>
          Tracks <span className="spacer" />
          <button className="btn" onClick={addTrack}>
            <Plus size={14} /> Add
          </button>
        </h3>
        {!tracks.length && <p className="muted">A track follows one object. Add one, then mark it frame by frame.</p>}
        {tracks.map((t) => (
          <div
            key={t.id}
            className={`track-row ${t.id === activeTrackId ? 'active' : ''}`}
            onClick={() => setActiveTrack(t.id)}
          >
            <input
              type="color"
              aria-label="Track color"
              value={t.color}
              onChange={(e) => updateTrack(t.id, { color: e.target.value })}
            />
            <input
              className="field name"
              aria-label="Track name"
              defaultValue={t.name}
              key={t.name}
              onBlur={(e) => e.target.value.trim() && e.target.value !== t.name && updateTrack(t.id, { name: e.target.value.trim() })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                e.stopPropagation()
              }}
            />
            <span className="inline mass" onClick={(e) => e.stopPropagation()}>
              <NumberField
                label={`Mass of ${t.name}`}
                value={t.mass}
                step={0.1}
                min={0}
                onCommit={(v) => v !== null && v > 0 && updateTrack(t.id, { mass: v })}
              />
              <span className="muted">kg</span>
            </span>
            <span className="count">{Object.keys(t.points).length} pts</span>
            <button
              className="btn danger"
              title="Delete track"
              onClick={(e) => {
                e.stopPropagation()
                const n = Object.keys(t.points).length
                if (!n || confirm(`Delete “${t.name}” and its ${n} points?`)) removeTrack(t.id)
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>

      <div className="section">
        <h3>Calibration</h3>
        <div className="form-grid">
          <label>Stick length</label>
          <span className="inline">
            <NumberField
              label="Stick length"
              value={cal.stick.length}
              onCommit={(v) => v && v > 0 && setCal({ stick: { ...cal.stick, length: v } })}
            />
            <input
              className="field"
              aria-label="Units"
              style={{ width: 64 }}
              defaultValue={cal.units}
              key={cal.units}
              onBlur={(e) => e.target.value.trim() && e.target.value !== cal.units && setCal({ units: e.target.value.trim() })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                e.stopPropagation()
              }}
            />
          </span>
          <label>Scale</label>
          <span className="muted">
            {pixelsPerUnit(cal).toFixed(2)} px per {cal.units}
          </span>
          <label>Gravity g</label>
          <span className="inline">
            <NumberField
              label="Gravity"
              value={gravity}
              step={0.01}
              onCommit={(v) =>
                v !== null && v >= 0 && edit((p) => ({ ...p, gravity: v === STANDARD_GRAVITY ? undefined : v }))
              }
            />
            m/s²
          </span>
          <label>Axis angle</label>
          <span className="inline">
            <NumberField
              label="Axis angle"
              value={degrees}
              onCommit={(v) => setCal({ angle: ((v ?? 0) * Math.PI) / 180 })}
            />
            °
          </span>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          Drag the green stick's ends onto something of known length in the video. Drag the yellow origin to move the
          axes, and the handle on the x axis to rotate them. Potential energy U = m·g·y counts height from the origin,
          so keep the y axis pointing up.
          {gravityIn(cal.units) === null && ` U and E need a length unit of m, cm, mm, km, ft, in or yd.`}
        </p>
      </div>

      <Vectors />

      <div className="section">
        <h3>Autotrack</h3>
        <div className="form-grid">
          <label>Template size</label>
          <span className="inline">
            <NumberField
              label="Template size"
              value={autotrack.templateRadius === null ? null : autotrack.templateRadius * 2 + 1}
              placeholder={video ? String(defaultTemplateRadius(video.info.width, video.info.height) * 2 + 1) : 'auto'}
              allowEmpty
              onCommit={(v) =>
                setAutotrack({ templateRadius: v && v >= 5 ? Math.min(81, Math.round((v - 1) / 2)) : null })
              }
            />
            px
          </span>
          <label>Min. match</label>
          <span className="inline">
            <NumberField
              label="Minimum match"
              value={autotrack.minScore}
              step={0.05}
              onCommit={(v) => v !== null && setAutotrack({ minScore: Math.max(0.3, Math.min(0.99, v)) })}
            />
            <span className="muted">0–1</span>
          </span>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          Mark the object, then press <b>Autotrack</b> (A). It follows the object to the end of the clip and stops
          where the match drops below the minimum. Make the template a bit larger than the object.
        </p>
      </div>

      {video && (
        <div className="section">
          <h3>Video</h3>
          <div className="form-grid">
            <label>File</label>
            <span style={{ overflowWrap: 'anywhere' }}>{video.info.name}</span>
            <label>Size</label>
            <span>
              {video.info.width} × {video.info.height}
            </span>
            <label>Frames</label>
            <span>
              {video.info.frameCount} at {video.info.fps.toFixed(2)} fps
            </span>
            <label>Decoder</label>
            <span className="muted">
              {video.info.backend === 'webcodecs' ? `WebCodecs (${video.info.codec})` : 'Browser video element'}
            </span>
          </div>
        </div>
      )}
    </>
  )
}

function Vectors() {
  const show = useStore((s) => s.show)
  const length = useStore((s) => s.vectorLength)
  const { toggle, setVectorLength } = useStore.getState()
  return (
    <div className="section">
      <h3>Vectors</h3>
      <div className="form-grid">
        <label>Show</label>
        <span className="inline">
          <label className="inline">
            <input type="checkbox" checked={show.velocity} onChange={() => toggle('velocity')} /> Velocity
          </label>
          <label className="inline">
            <input type="checkbox" checked={show.acceleration} onChange={() => toggle('acceleration')} /> Acceleration
          </label>
        </span>
        <label>Where</label>
        <span className="inline">
          <label className="inline">
            <input type="checkbox" checked={show.vectorsEverywhere} onChange={() => toggle('vectorsEverywhere')} />
            At every marked frame
          </label>
        </span>
        <label htmlFor="vector-length">Length</label>
        <span className="inline">
          <input
            id="vector-length"
            type="range"
            min={-2}
            max={2}
            step={0.1}
            value={Math.log2(length)}
            onChange={(e) => setVectorLength(2 ** Number(e.target.value))}
            onDoubleClick={() => setVectorLength(1)}
          />
          <span className="muted">×{formatNumber(length, 2)}</span>
        </span>
      </div>
      <p className="muted" style={{ marginBottom: 0 }}>
        Arrows start at each tracked point. Velocity is solid, acceleration dashed. Lengths are scaled so a typical
        vector is easy to see; double-click the slider to reset it.
      </p>
    </div>
  )
}
