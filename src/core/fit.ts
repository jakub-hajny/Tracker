/** Least-squares curve fitting for plot data. */

export type FitModel = 'linear' | 'quadratic' | 'cubic' | 'exponential' | 'sinusoid'

export interface FitParam {
  name: string
  value: number
  /** Unit, built from the plot's x and y units. Empty when dimensionless. */
  unit: string
}

export interface FitResult {
  model: FitModel
  params: FitParam[]
  /** Evaluates the fitted curve. */
  f: (x: number) => number
  /** Coefficient of determination. */
  r2: number
  /** Root-mean-square residual, in y units. */
  rmse: number
  n: number
}

export const FIT_MODELS: { key: FitModel; label: string; formula: (y: string, x: string) => string; minPoints: number }[] = [
  { key: 'linear', label: 'Linear', formula: (y, x) => `${y} = A·${x} + B`, minPoints: 2 },
  { key: 'quadratic', label: 'Quadratic', formula: (y, x) => `${y} = A·${x}² + B·${x} + C`, minPoints: 3 },
  { key: 'cubic', label: 'Cubic', formula: (y, x) => `${y} = A·${x}³ + B·${x}² + C·${x} + D`, minPoints: 4 },
  { key: 'exponential', label: 'Exponential', formula: (y, x) => `${y} = A·e^(B·${x}) + C`, minPoints: 4 },
  { key: 'sinusoid', label: 'Sinusoid', formula: (y, x) => `${y} = A·sin(ω·${x} + φ) + C`, minPoints: 5 },
]

/** Unit of y / x^power, e.g. m/s². */
export function unitRatio(y: string, x: string, power: number): string {
  if (power === 0) return y
  // m/s over s is m/s², not m/s/s.
  const powers: Record<string, number> = { '': 1, '²': 2, '³': 3 }
  const m = y.match(/^(.+)\/(.+?)(²|³)?$/)
  if (m && m[2] === x) return `${m[1]}/${x}${sup(powers[m[3] ?? ''] + power)}`
  if (y === x) {
    if (power === 1) return ''
    return `1/${x}${sup(power - 1)}`
  }
  return `${y || '1'}/${x}${sup(power)}`
}

const sup = (p: number) => (p === 1 ? '' : p === 2 ? '²' : p === 3 ? '³' : `^${p}`)

/** Solves the least-squares problem min |B c - y| for a small basis via normal equations. */
function linearLeastSquares(basis: number[][], ys: number[]): number[] | null {
  const k = basis.length
  const A = Array.from({ length: k }, () => new Array<number>(k + 1).fill(0))
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) {
      let s = 0
      for (let n = 0; n < ys.length; n++) s += basis[i][n] * basis[j][n]
      A[i][j] = A[j][i] = s
    }
    let s = 0
    for (let n = 0; n < ys.length; n++) s += basis[i][n] * ys[n]
    A[i][k] = s
  }
  // Gaussian elimination with partial pivoting.
  for (let c = 0; c < k; c++) {
    let p = c
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    if (Math.abs(A[p][c]) < 1e-300) return null
    ;[A[c], A[p]] = [A[p], A[c]]
    for (let r = 0; r < k; r++) {
      if (r === c) continue
      const m = A[r][c] / A[c][c]
      for (let j = c; j <= k; j++) A[r][j] -= m * A[c][j]
    }
  }
  const out = A.map((row, i) => row[k] / row[i])
  return out.every(Number.isFinite) ? out : null
}

function sumSquares(xs: number[], ys: number[], f: (x: number) => number): number {
  let s = 0
  for (let i = 0; i < xs.length; i++) s += (ys[i] - f(xs[i])) ** 2
  return s
}

const binomial = (n: number, k: number) => {
  let r = 1
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i
  return r
}

/** Polynomial coefficients, highest power first. Fits in scaled x for numerical stability. */
function fitPolynomial(xs: number[], ys: number[], degree: number): number[] | null {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length
  const scale = Math.max(...xs.map((x) => Math.abs(x - mean))) || 1
  const us = xs.map((x) => (x - mean) / scale)
  const basis = Array.from({ length: degree + 1 }, (_, k) => us.map((u) => u ** k))
  const c = linearLeastSquares(basis, ys)
  if (!c) return null
  // Expand Σ c_k ((x − m)/s)^k into powers of x.
  const coef = new Array<number>(degree + 1).fill(0)
  for (let k = 0; k <= degree; k++) {
    for (let j = 0; j <= k; j++) coef[j] += (c[k] / scale ** k) * binomial(k, j) * (-mean) ** (k - j)
  }
  return coef.reverse()
}

/** Minimises g over [a, b] by golden-section search. */
function goldenMin(g: (v: number) => number, a: number, b: number, iterations = 80): number {
  const r = (Math.sqrt(5) - 1) / 2
  let c = b - r * (b - a)
  let d = a + r * (b - a)
  let gc = g(c)
  let gd = g(d)
  for (let i = 0; i < iterations; i++) {
    if (gc < gd) {
      b = d
      d = c
      gd = gc
      c = b - r * (b - a)
      gc = g(c)
    } else {
      a = c
      c = d
      gc = gd
      d = a + r * (b - a)
      gd = g(d)
    }
  }
  return (a + b) / 2
}

/**
 * Models linear in all but one parameter θ: solve the linear part exactly for each θ,
 * scan a grid of θ, then refine the best one. Needs no starting guess.
 */
function fitSeparable(
  xs: number[],
  ys: number[],
  basisFor: (theta: number) => ((x: number) => number)[],
  grid: number[],
): { theta: number; c: number[] } | null {
  const residual = (theta: number) => {
    const fns = basisFor(theta)
    const c = linearLeastSquares(
      fns.map((fn) => xs.map(fn)),
      ys,
    )
    if (!c) return { ss: Infinity, c }
    return { ss: sumSquares(xs, ys, (x) => fns.reduce((s, fn, i) => s + c[i] * fn(x), 0)), c }
  }
  let best = -1
  let bestSS = Infinity
  const scores = grid.map((theta, i) => {
    const { ss } = residual(theta)
    if (ss < bestSS) {
      bestSS = ss
      best = i
    }
    return ss
  })
  if (best < 0 || !Number.isFinite(scores[best])) return null
  const lo = grid[Math.max(0, best - 1)]
  const hi = grid[Math.min(grid.length - 1, best + 1)]
  const theta = goldenMin((t) => residual(t).ss, lo, hi)
  const { c } = residual(theta)
  return c ? { theta, c } : null
}

/** Fits `model` to the points, or returns null when there are too few or it fails. */
export function fit(model: FitModel, xs: number[], ys: number[], units: { x: string; y: string }): FitResult | null {
  const spec = FIT_MODELS.find((m) => m.key === model)!
  const n = xs.length
  if (n < spec.minPoints || n !== ys.length) return null
  const xmin = Math.min(...xs)
  const xmax = Math.max(...xs)
  const span = xmax - xmin
  if (!(span > 0)) return null
  const u = units

  let params: FitParam[]
  let f: (x: number) => number

  if (model === 'linear' || model === 'quadratic' || model === 'cubic') {
    const degree = model === 'linear' ? 1 : model === 'quadratic' ? 2 : 3
    const coef = fitPolynomial(xs, ys, degree)
    if (!coef) return null
    params = coef.map((value, i) => ({ name: 'ABCD'[i], value, unit: unitRatio(u.y, u.x, degree - i) }))
    f = (x) => coef.reduce((s, c) => s * x + c, 0)
  } else if (model === 'exponential') {
    // A·e^(B·x) + C, with x shifted to the data start so e^(B·x) stays finite.
    const grid = Array.from({ length: 401 }, (_, i) => (-20 + i * 0.1) / span).filter((b) => Math.abs(b * span) > 1e-9)
    const res = fitSeparable(xs, ys, (b) => [(x) => Math.exp(b * (x - xmin)), () => 1], grid)
    if (!res) return null
    const b = res.theta
    const a = res.c[0] * Math.exp(-b * xmin)
    const c = res.c[1]
    params = [
      { name: 'A', value: a, unit: u.y },
      { name: 'B', value: b, unit: unitRatio('', u.x, 1) || '1' },
      { name: 'C', value: c, unit: u.y },
    ]
    f = (x) => a * Math.exp(b * x) + c
  } else {
    // A·sin(ω·x + φ) + C, scanning ω from a quarter period over the data up to the sampling limit.
    const maxCycles = Math.max(1, (n - 1) / 2)
    const grid: number[] = []
    for (let k = 0.25; k <= maxCycles; k += 0.05) grid.push((2 * Math.PI * k) / span)
    const res = fitSeparable(xs, ys, (w) => [(x) => Math.sin(w * x), (x) => Math.cos(w * x), () => 1], grid)
    if (!res) return null
    const w = res.theta
    const [s, c, offset] = res.c
    // A·sin + B·cos = R·sin(ωx + φ), with φ in (−π, π].
    const amp = Math.hypot(s, c)
    const phase = Math.atan2(c, s)
    params = [
      { name: 'A', value: amp, unit: u.y },
      { name: 'ω', value: w, unit: `rad/${u.x}` },
      { name: 'φ', value: phase, unit: 'rad' },
      { name: 'C', value: offset, unit: u.y },
    ]
    f = (x) => amp * Math.sin(w * x + phase) + offset
  }

  const ss = sumSquares(xs, ys, f)
  const mean = ys.reduce((a, b) => a + b, 0) / n
  const tot = ys.reduce((s, y) => s + (y - mean) ** 2, 0)
  if (!Number.isFinite(ss)) return null
  return { model, params, f, r2: tot > 0 ? 1 - ss / tot : 1, rmse: Math.sqrt(ss / n), n }
}
