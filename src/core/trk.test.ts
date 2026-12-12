import { describe, expect, it } from 'vitest'
import truthJson from '../../e2e/fixtures/projectile.json?raw'
import trk from '../../e2e/fixtures/projectile.trk?raw'
import trzDataUrl from '../../e2e/fixtures/projectile.trz?inline'
import { imageToWorld, pixelsPerUnit } from './coords'
import { importTrk, parseXml, TrkError } from './trk'
import { readZip } from './zip'

const truth = JSON.parse(truthJson) as {
  fps: number
  balls: { x: number; y: number }[]
}

describe('xml', () => {
  it('reads elements, attributes, entities, CDATA and comments', () => {
    const el = parseXml(
      '<?xml version="1.0"?><!-- hi --><a k="1 &amp; 2"><b>x &lt; y</b><c/><![CDATA[<raw & text>]]></a>',
    )
    expect(el.tag).toBe('a')
    expect(el.attrs.k).toBe('1 & 2')
    expect(el.children.map((c) => c.tag)).toEqual(['b', 'c'])
    expect(el.children[0].text).toBe('x < y')
    expect(el.text).toBe('<raw & text>')
  })

  it('reports malformed input', () => {
    expect(() => parseXml('<a><b></a>')).toThrow(TrkError)
    expect(() => parseXml('<a>')).toThrow(/unclosed/)
  })
})

describe('trk import', () => {
  const { project, videoPath, skipped, imageSequence } = importTrk(trk, 'projectile.trk')

  it('reads the clip, time base and video', () => {
    expect(project.name).toBe('projectile')
    expect(project.clip).toEqual({ startFrame: 0, endFrame: 42, stepSize: 2, fpsOverride: truth.fps })
    expect(videoPath).toBe('videos/projectile.mp4')
    expect(project.video).toMatchObject({ name: 'projectile.mp4', size: 0, width: 640, height: 480 })
    expect(imageSequence).toBe(false)
  })

  it('keeps point-mass marks on their video frames, with name, colour and mass', () => {
    expect(project.tracks).toHaveLength(1)
    const [ball] = project.tracks
    expect(ball).toMatchObject({ name: 'ball & spin', color: '#33ff00', mass: 0.2 })
    expect(Object.keys(ball.points).map(Number)).toEqual(Array.from({ length: 22 }, (_, i) => i * 2))
    expect(ball.points[10].x).toBeCloseTo(truth.balls[10].x, 9)
    expect(ball.points[10].y).toBeCloseTo(truth.balls[10].y, 9)
  })

  it('uses the calibration stick and coordinate system', () => {
    const cal = project.calibration
    expect(pixelsPerUnit(cal)).toBeCloseTo(100, 9)
    expect(cal.stick.length).toBe(1)
    expect(cal.units).toBe('m')
    // The origin is where the ball starts, so it is at (0, 0) in world units.
    const w = imageToWorld(cal, truth.balls[0])
    expect(w.x).toBeCloseTo(0, 9)
    expect(w.y).toBeCloseTo(0, 9)
  })

  it('lists tracks it can not bring over', () => {
    expect(skipped).toEqual(['protractor (Protractor)'])
  })

  it('reads Tracker angles as degrees counterclockwise and makes a stick when there is none', () => {
    const rotated = trk
      .replace('<property name="angle" type="double">0.0</property>', '<property name="angle" type="double">30</property>')
      // A read-only tape is a measuring tape, not a calibration stick.
      .replace('<property name="readonly" type="boolean">false</property>', '<property name="readonly" type="boolean">true</property>')
    const { project: p } = importTrk(rotated)
    expect(p.calibration.angle).toBeCloseTo(Math.PI / 6, 9)
    expect(pixelsPerUnit(p.calibration)).toBeCloseTo(100, 9)
    expect([1, 2, 5]).toContain(p.calibration.stick.length)
  })

  it('rejects other XML', () => {
    expect(() => importTrk('<object class="java.awt.Color"></object>')).toThrow(/not a Tracker project/)
  })
})

describe('zip', () => {
  it('lists and inflates the entries of a .trz', async () => {
    const bytes = Uint8Array.from(atob(trzDataUrl.slice(trzDataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0))
    const entries = readZip(bytes.buffer)
    expect(entries.map((e) => e.name).sort()).toEqual(['projectile.trk', 'projectile_info.html', 'videos/projectile.mp4'])
    const inner = entries.find((e) => e.name === 'projectile.trk')!
    expect(new TextDecoder().decode(await inner.read())).toBe(trk)
    const video = entries.find((e) => e.name.endsWith('.mp4'))!
    expect((await video.read()).length).toBe(video.size)
  })
})
