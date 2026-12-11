import { Pause, Play, Settings2, SkipBack, SkipForward, StepBack, StepForward } from 'lucide-react'
import { useEffect, useState } from 'react'
import { clipTimes } from '../core/kinematics'
import type { ClipSettings } from '../core/project'
import { useStore } from '../state/store'
import { NumberField } from './fields'

export function Timeline() {
  const video = useStore((s) => s.video)
  const frame = useStore((s) => s.frame)
  const clip = useStore((s) => s.project.clip)
  const playing = useStore((s) => s.playing)
  const [showClip, setShowClip] = useState(false)
  const { step, setFrame, setPlaying } = useStore.getState()

  const frameCount = video?.info.frameCount ?? 0
  const frameTimes = video?.info.frameTimes ?? []
  const t = frameCount ? clipTimes(clip, frameTimes, [frame])[0] : 0

  // Playback: advance one clip step at a time, pacing by the clip's timestamps.
  useEffect(() => {
    if (!playing || !video) return
    const { frame: f, project } = useStore.getState()
    const next = f + project.clip.stepSize
    if (next > project.clip.endFrame) {
      setPlaying(false)
      return
    }
    let cancelled = false
    const [t0, t1] = clipTimes(project.clip, video.info.frameTimes, [f, next])
    const started = performance.now()
    video.getFrame(next).then(() => {
      const wait = Math.max(0, (t1 - t0) * 1000 - (performance.now() - started))
      setTimeout(() => !cancelled && useStore.getState().setFrame(next), wait)
    })
    return () => {
      cancelled = true
    }
  }, [playing, frame, video, setPlaying])

  function togglePlay() {
    const s = useStore.getState()
    if (!s.playing && s.frame >= s.project.clip.endFrame) s.setFrame(s.project.clip.startFrame)
    setPlaying(!s.playing)
  }

  function setClip(patch: Partial<ClipSettings>) {
    useStore.getState().edit((p) => {
      const c = { ...p.clip, ...patch }
      const last = frameCount - 1
      c.startFrame = Math.max(0, Math.min(last, Math.round(c.startFrame)))
      c.endFrame = Math.max(c.startFrame, Math.min(last, Math.round(c.endFrame)))
      c.stepSize = Math.max(1, Math.round(c.stepSize))
      return { ...p, clip: c }
    })
  }

  const disabled = !video
  return (
    <div className="timeline">
      <div className="segmented">
        <button className="btn" title="Clip start (Home)" disabled={disabled} onClick={() => setFrame(clip.startFrame)}>
          <SkipBack size={15} />
        </button>
        <button className="btn" title="Previous step (←)" disabled={disabled} onClick={() => step(-1)}>
          <StepBack size={15} />
        </button>
        <button className="btn" title="Play / pause (Space)" disabled={disabled} onClick={togglePlay}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <button className="btn" title="Next step (→)" disabled={disabled} onClick={() => step(1)}>
          <StepForward size={15} />
        </button>
        <button className="btn" title="Clip end (End)" disabled={disabled} onClick={() => setFrame(clip.endFrame)}>
          <SkipForward size={15} />
        </button>
      </div>

      <input
        className="scrubber"
        type="range"
        aria-label="Frame"
        min={0}
        max={Math.max(0, frameCount - 1)}
        value={frame}
        disabled={disabled}
        onChange={(e) => setFrame(Number(e.target.value))}
      />

      <div className="readout" data-testid="frame-readout">
        frame <b>{frame}</b>
        <span className="muted"> / {Math.max(0, frameCount - 1)}</span>
        {'  '}t <b>{t.toFixed(3)}</b> s
      </div>

      <button
        className="btn"
        title="Clip settings"
        aria-pressed={showClip}
        disabled={disabled}
        onClick={() => setShowClip(!showClip)}
      >
        <Settings2 size={15} /> Clip
      </button>

      {showClip && video && (
        <div className="clip-fields">
          <label className="inline">
            Start
            <NumberField value={clip.startFrame} onCommit={(v) => v !== null && setClip({ startFrame: v })} step={1} />
          </label>
          <label className="inline">
            End
            <NumberField value={clip.endFrame} onCommit={(v) => v !== null && setClip({ endFrame: v })} step={1} />
          </label>
          <label className="inline">
            Step
            <NumberField value={clip.stepSize} onCommit={(v) => v !== null && setClip({ stepSize: v })} step={1} min={1} />
          </label>
          <label className="inline" title="Use for slow-motion video: the real-time frame rate it was recorded at">
            Frame rate
            <NumberField
              value={clip.fpsOverride}
              placeholder={video.info.fps.toFixed(2)}
              onCommit={(v) => setClip({ fpsOverride: v && v > 0 ? v : null })}
              allowEmpty
            />
            fps
          </label>
        </div>
      )}
    </div>
  )
}
