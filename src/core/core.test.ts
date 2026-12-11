import { describe, expect, it } from 'vitest'
import { imageToWorld, pixelsPerUnit, screenAngle, worldToImage } from './coords'
import { clipTimes, computeKinematics, toCSV } from './kinematics'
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
    expect(header).toBe('frame,t (s),x (m),y (m),vx (m/s),vy (m/s),v (m/s),ax (m/s²),ay (m/s²),a (m/s²)')
    expect(first.startsWith('0,0,')).toBe(true)
    expect(first.endsWith(',,,,,,')).toBe(true)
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
