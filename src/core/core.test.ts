import { describe, expect, it } from 'vitest'
import { imageToWorld, pixelsPerUnit, screenAngle, worldToImage } from './coords'
import { clipTimes, computeKinematics, gravityIn, toCSV } from './kinematics'
import {
  clipFrames,
  defaultCalibration,
  parseProject,
  projectForVideo,
  serializeProject,
  type Calibration,
  type Track,
} from './project'

const cal: Calibration = {
  stick: { a: { x: 0, y: 0 }, b: { x: 300, y: 400 }, length: 5 }, // 500 px = 5 m
  units: 'm',
  origin: { x: 320, y: 240 },
  angle: Math.PI / 6,
}

describe('coords', () => {
  it('derives scale from the stick', () => {
    expect(pixelsPerUnit(cal)).toBe(100)
  })

  it('flips y so world y points up', () => {
    const flat = { ...cal, angle: 0 }
    expect(imageToWorld(flat, { x: 420, y: 140 })).toEqual({ x: 1, y: 1 })
  })

  it('rotates the axes counterclockwise on screen', () => {
    // A point one unit along the rotated x axis sits up-and-right of the origin on screen.
    const p = worldToImage(cal, { x: 1, y: 0 })
    expect(p.x).toBeCloseTo(320 + 100 * Math.cos(Math.PI / 6))
    expect(p.y).toBeCloseTo(240 - 100 * Math.sin(Math.PI / 6))
    expect(screenAngle(cal.origin, p)).toBeCloseTo(cal.angle)
  })

  it('round-trips image ↔ world', () => {
    for (const p of [{ x: 0, y: 0 }, { x: 123.4, y: 567.8 }, { x: -50, y: 1e3 }]) {
      const back = worldToImage(cal, imageToWorld(cal, p))
      expect(back.x).toBeCloseTo(p.x, 9)
      expect(back.y).toBeCloseTo(p.y, 9)
    }
  })
})

describe('kinematics', () => {
  const g = 9.8
  const fps = 30
  const frameTimes = Array.from({ length: 40 }, (_, i) => i / fps)

  function projectile(times: number[]): Track {
    const flat = { ...cal, angle: 0 }
    const points: Track['points'] = {}
    times.forEach((t, f) => {
      points[f] = worldToImage(flat, { x: 2 * t, y: 5 * t - (g / 2) * t * t })
    })
    return { id: 't', name: 'ball', color: '#f00', mass: 1, points }
  }

  it('recovers constant acceleration and velocity from a parabola', () => {
    const track = projectile(frameTimes)
    const clip = { startFrame: 0, endFrame: 39, stepSize: 1, fpsOverride: null }
    const rows = computeKinematics(track, { ...cal, angle: 0 }, clip, frameTimes)
    expect(rows).toHaveLength(40)
    expect(rows[0].vx).toBeNull()
    expect(rows[39].ay).toBeNull()
    for (const r of rows.slice(1, -1)) {
      expect(r.ax).toBeCloseTo(0, 6)
      expect(r.ay).toBeCloseTo(-g, 6)
      expect(r.vx).toBeCloseTo(2, 6)
      expect(r.vy).toBeCloseTo(5 - g * r.t, 6)
    }
  })

  it('stays exact with variable frame timing', () => {
    const vfr = frameTimes.map((t, i) => t + (i % 3) * 0.004)
    const track = projectile(vfr)
    const clip = { startFrame: 0, endFrame: 39, stepSize: 1, fpsOverride: null }
    const rows = computeKinematics(track, { ...cal, angle: 0 }, clip, vfr)
    for (const r of rows.slice(1, -1)) expect(r.ay).toBeCloseTo(-g, 6)
  })

  it('honours step size and leaves gaps where points are missing', () => {
    const track = projectile(frameTimes)
    delete track.points[10]
    const clip = { startFrame: 4, endFrame: 20, stepSize: 2, fpsOverride: null }
    const rows = computeKinematics(track, { ...cal, angle: 0 }, clip, frameTimes)
    expect(rows.map((r) => r.frame)).toEqual([4, 6, 8, 10, 12, 14, 16, 18, 20])
    expect(rows[0].t).toBe(0)
    expect(rows[1].t).toBeCloseTo(2 / fps)
    const at = (f: number) => rows.find((r) => r.frame === f)!
    expect(at(10).x).toBeNull()
    expect(at(8).vx).toBeNull()
    expect(at(12).vx).toBeNull()
    expect(at(14).ay).toBeCloseTo(-g, 6)
  })

  it('uses the fps override for slow-motion footage', () => {
    const clip = { startFrame: 10, endFrame: 12, stepSize: 1, fpsOverride: 240 }
    expect(clipTimes(clip, frameTimes, [10, 11, 12])).toEqual([0, 1 / 240, 2 / 240])
  })

  it('exports CSV with units in the header', () => {
    const track = projectile(frameTimes)
    const clip = { startFrame: 0, endFrame: 2, stepSize: 1, fpsOverride: null }
    const csv = toCSV(computeKinematics(track, cal, clip, frameTimes), 'm')
    const [header, first] = csv.trim().split('\n')
    expect(header).toBe(
      'frame,t (s),x (m),y (m),vx (m/s),vy (m/s),v (m/s),ax (m/s²),ay (m/s²),a (m/s²),' +
        'px (kg·m/s),py (kg·m/s),p (kg·m/s),K (J),U (J),E (J)',
    )
    const cells = first.split(',')
    expect(cells.slice(0, 2)).toEqual(['0', '0'])
    // The first frame has a position, so U, but no velocity, so no p, K or E.
    expect(cells.slice(4, 14).every((c) => c === '')).toBe(true)
    expect(cells[14]).not.toBe('')
    expect(cells[15]).toBe('')
  })

  it('conserves mechanical energy in free fall and scales momentum with mass', () => {
    const track = { ...projectile(frameTimes), mass: 2 }
    const clip = { startFrame: 0, endFrame: 39, stepSize: 1, fpsOverride: null }
    const rows = computeKinematics(track, { ...cal, angle: 0 }, clip, frameTimes, g)
    const inner = rows.slice(1, -1)
    // Released from the origin at (2, 5) m/s: E = ½·2·(2² + 5²) = 29 J throughout.
    for (const r of inner) {
      expect(r.E).toBeCloseTo(29, 6)
      expect(r.K! + r.U!).toBeCloseTo(r.E!, 9)
      expect(r.px).toBeCloseTo(4, 6)
      expect(r.p).toBeCloseTo(2 * r.v!, 9)
    }
    expect(rows[0].U).toBeCloseTo(0, 9)
    expect(rows[0].K).toBeNull()
  })

  it('converts g to the length unit, and leaves U blank for units it does not know', () => {
    expect(gravityIn('m')).toBe(9.81)
    expect(gravityIn('cm')).toBeCloseTo(981, 9)
    expect(gravityIn('ft', 9.80665)).toBeCloseTo(32.174, 3)
    expect(gravityIn('px')).toBeNull()
    const track = projectile(frameTimes)
    const clip = { startFrame: 0, endFrame: 5, stepSize: 1, fpsOverride: null }
    const rows = computeKinematics(track, { ...cal, angle: 0, units: 'furlong' }, clip, frameTimes)
    expect(rows[2].K).not.toBeNull()
    expect(rows[2].U).toBeNull()
    expect(rows[2].E).toBeNull()
  })
})

describe('project', () => {
  it('builds clip frames inclusive of the end frame', () => {
    expect(clipFrames({ startFrame: 2, endFrame: 8, stepSize: 3, fpsOverride: null })).toEqual([2, 5, 8])
  })

  it('round-trips through JSON', () => {
    const p = projectForVideo({ name: 'drop.mp4', size: 1, width: 640, height: 480, frameCount: 90, fps: 30 })
    expect(p.name).toBe('drop')
    expect(p.clip.endFrame).toBe(89)
    expect(p.calibration).toEqual(defaultCalibration(640, 480))
    expect(parseProject(serializeProject(p))).toEqual(p)
  })

  it('rejects files it cannot read', () => {
    expect(() => parseProject('nope')).toThrow('not valid JSON')
    expect(() => parseProject('{"version": 99, "clip": {}, "calibration": {}, "tracks": []}')).toThrow('newer')
    expect(() => parseProject('{"foo": 1}')).toThrow('Not a tracker project')
  })
})
