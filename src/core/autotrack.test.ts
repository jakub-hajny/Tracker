import { describe, expect, it } from 'vitest'
import { evolveTemplate, findTemplate, makeTemplate, type Pixels } from './autotrack'

/** Grey noise-free background with a soft orange blob centred at (bx, by). */
function scene(w: number, h: number, bx: number, by: number, brightness = 1): Pixels {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d2 = (x - bx) ** 2 + (y - by) ** 2
      const blob = Math.exp(-d2 / (2 * 4 ** 2))
      const bg = 40 + ((x * 7 + y * 13) % 11) // faint texture
      const i = (y * w + x) * 4
      data[i] = (bg + blob * 200) * brightness
      data[i + 1] = (bg + blob * 100) * brightness
      data[i + 2] = bg * brightness
      data[i + 3] = 255
    }
  }
  return { data, width: w, height: h }
}

describe('autotrack', () => {
  const t = makeTemplate(scene(120, 100, 40, 50), 40, 50, 8)!

  it('finds a moved object to sub-pixel precision', () => {
    for (const [x, y] of [
      [55.3, 47.8],
      [38.6, 61.2],
      [70, 50],
    ]) {
      const m = findTemplate(scene(120, 100, x, y), t, { x: 50, y: 52 }, 24)!
      expect(m.score).toBeGreaterThan(0.95)
      expect(Math.abs(m.x - x)).toBeLessThan(0.25)
      expect(Math.abs(m.y - y)).toBeLessThan(0.25)
    }
  })

  it('ignores uniform brightness changes', () => {
    const m = findTemplate(scene(120, 100, 60, 40, 0.6), t, { x: 58, y: 42 }, 10)!
    expect(m.score).toBeGreaterThan(0.95)
    expect(Math.abs(m.x - 60)).toBeLessThan(0.25)
  })

  it('reports a low score when the object is gone', () => {
    const empty = scene(120, 100, -100, -100)
    const m = findTemplate(empty, t, { x: 60, y: 50 }, 10)!
    expect(m.score).toBeLessThan(0.5)
  })

  it('works on a crop given its origin', () => {
    const full = scene(120, 100, 80.4, 30.2)
    const crop: Pixels = { width: 50, height: 40, data: new Uint8ClampedArray(50 * 40 * 4) }
    for (let y = 0; y < 40; y++)
      crop.data.set(full.data.subarray(((y + 10) * 120 + 60) * 4, ((y + 10) * 120 + 110) * 4), y * 50 * 4)
    const m = findTemplate(crop, t, { x: 82, y: 32 }, 12, { x: 60, y: 10 })!
    expect(Math.abs(m.x - 80.4)).toBeLessThan(0.25)
    expect(Math.abs(m.y - 30.2)).toBeLessThan(0.25)
  })

  it('rejects templates off the edge or without features', () => {
    expect(makeTemplate(scene(120, 100, 40, 50), 3, 50, 8)).toBeNull()
    const flat: Pixels = { width: 30, height: 30, data: new Uint8ClampedArray(30 * 30 * 4).fill(90) }
    expect(makeTemplate(flat, 15, 15, 5)).toBeNull()
  })

  it('evolves without losing the object', () => {
    const next = evolveTemplate(t, scene(120, 100, 40, 50, 0.8), 40, 50, 0.2)
    const m = findTemplate(scene(120, 100, 45, 52), next, { x: 44, y: 51 }, 8)!
    expect(m.score).toBeGreaterThan(0.95)
  })
})
