import { describe, expect, it } from 'vitest'
import { imageToWorld } from './coords'
import { defaultCalibration } from './project'
import { autoVectorScale, worldVectorToImage } from './vectors'

describe('vectors', () => {
  const cal = { ...defaultCalibration(640, 480), angle: 0.5 }
  cal.stick = { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, length: 1 } // 100 px per unit

  it('points the arrow the way the world vector goes, through any axis rotation', () => {
    const v = { x: 3, y: -2 }
    const d = worldVectorToImage(cal, v, 0.1)
    // The arrow tip, read back in world units, sits v·0.1 s from its tail.
    const tail = imageToWorld(cal, { x: 200, y: 200 })
    const tip = imageToWorld(cal, { x: 200 + d.x, y: 200 + d.y })
    expect(tip.x - tail.x).toBeCloseTo(0.3, 10)
    expect(tip.y - tail.y).toBeCloseTo(-0.2, 10)
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(Math.hypot(3, 2) * 100 * 0.1, 10)
  })

  it('sizes a typical vector to a share of the diagonal and ignores spikes', () => {
    const mags = [...Array(95).fill(2), 1000, 1000, 1000, 1000, 1000]
    const s = autoVectorScale(mags, cal, 800, 0.15)!
    expect(2 * 100 * s).toBeCloseTo(120, 10)
    expect(autoVectorScale([], cal, 800)).toBeNull()
  })
})
