import { describe, expect, it } from 'vitest'
import { fit, unitRatio } from './fit'

const U = { x: 's', y: 'm' }
const range = (n: number, dt: number, t0 = 0) => Array.from({ length: n }, (_, i) => t0 + i * dt)
/** Deterministic pseudo-random noise in [−amp, amp]. */
function noise(n: number, amp: number) {
  let s = 12345
  return Array.from({ length: n }, () => {
    s = (s * 1103515245 + 12345) % 2 ** 31
    return (s / 2 ** 31 - 0.5) * 2 * amp
  })
}
const values = (r: ReturnType<typeof fit>) => r!.params.map((p) => p.value)

describe('fit', () => {
  it('recovers g from a projectile, with units', () => {
    const ts = range(43, 1 / 30)
    const ys = ts.map((t) => 0.2 + 7 * t - 4.9 * t * t)
    const r = fit('quadratic', ts, ys, U)!
    const [a, b, c] = values(r)
    expect(a).toBeCloseTo(-4.9, 9)
    expect(b).toBeCloseTo(7, 9)
    expect(c).toBeCloseTo(0.2, 9)
    expect(r.params.map((p) => p.unit)).toEqual(['m/s²', 'm/s', 'm'])
    expect(r.r2).toBeCloseTo(1, 12)
    expect(r.f(0.5)).toBeCloseTo(0.2 + 3.5 - 1.225, 9)
  })

  it('stays accurate far from x = 0', () => {
    const ts = range(50, 0.01, 1000)
    const ys = ts.map((t) => 3 * t + 2)
    const [a, b] = values(fit('linear', ts, ys, U))
    expect(a).toBeCloseTo(3, 6)
    expect(b).toBeCloseTo(2, 3)
  })

  it('fits a cubic', () => {
    const xs = range(20, 0.1, -1)
    const ys = xs.map((x) => 2 * x ** 3 - x ** 2 + 0.5 * x - 3)
    const r = fit('cubic', xs, ys, U)!
    values(r).forEach((v, i) => expect(v).toBeCloseTo([2, -1, 0.5, -3][i], 8))
  })

  it('fits exponential decay without a starting guess', () => {
    const ts = range(60, 0.05)
    const ys = ts.map((t) => 2.5 * Math.exp(-1.3 * t) + 0.4)
    const r = fit('exponential', ts, ys, U)!
    const [a, b, c] = values(r)
    expect(a).toBeCloseTo(2.5, 5)
    expect(b).toBeCloseTo(-1.3, 5)
    expect(c).toBeCloseTo(0.4, 5)
    expect(r.params[1].unit).toBe('1/s')
  })

  it('fits a noisy pendulum swing', () => {
    const ts = range(120, 1 / 30, 0.3)
    const e = noise(ts.length, 0.005)
    const ys = ts.map((t, i) => 0.12 * Math.sin(4.4 * t - 1) + 0.03 + e[i])
    const r = fit('sinusoid', ts, ys, U)!
    const [amp, w, phase, c] = values(r)
    expect(amp).toBeCloseTo(0.12, 2)
    expect(w).toBeCloseTo(4.4, 1)
    expect(phase).toBeCloseTo(-1, 1)
    expect(c).toBeCloseTo(0.03, 2)
    expect(r.r2).toBeGreaterThan(0.99)
    expect(r.rmse).toBeLessThan(0.005)
  })

  it('refuses too few points or a zero-width range', () => {
    expect(fit('quadratic', [0, 1], [1, 2], U)).toBeNull()
    expect(fit('linear', [1, 1, 1], [1, 2, 3], U)).toBeNull()
  })

  it('builds units', () => {
    expect(unitRatio('m', 's', 2)).toBe('m/s²')
    expect(unitRatio('m', 'm', 1)).toBe('')
    expect(unitRatio('m', 'm', 2)).toBe('1/m')
    expect(unitRatio('m/s', 's', 1)).toBe('m/s²')
    expect(unitRatio('m/s²', 's', 2)).toBe('m/s^4')
  })
})
