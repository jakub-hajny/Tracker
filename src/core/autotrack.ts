import type { Vec2 } from './project'

/** RGBA pixels, as in ImageData. */
export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** Zero-mean, unit-norm RGB patch of size (2r+1)². */
export interface Template {
  r: number
  values: Float32Array
}

export interface Match {
  /** Matched template centre in image px, sub-pixel. */
  x: number
  y: number
  /** Normalized cross-correlation, -1…1. */
  score: number
}

function normalize(values: Float32Array): boolean {
  let mean = 0
  for (const v of values) mean += v
  mean /= values.length
  let norm = 0
  for (let i = 0; i < values.length; i++) {
    values[i] -= mean
    norm += values[i] * values[i]
  }
  norm = Math.sqrt(norm)
  if (norm < 1e-6) return false
  for (let i = 0; i < values.length; i++) values[i] /= norm
  return true
}

/** Raw RGB patch centred on integer pixel (cx, cy), or null if it doesn't fit inside the image. */
function patch(img: Pixels, cx: number, cy: number, r: number): Float32Array | null {
  if (cx - r < 0 || cy - r < 0 || cx + r >= img.width || cy + r >= img.height) return null
  const size = 2 * r + 1
  const out = new Float32Array(size * size * 3)
  let k = 0
  for (let y = cy - r; y <= cy + r; y++) {
    let i = (y * img.width + cx - r) * 4
    for (let x = 0; x < size; x++, i += 4) {
      out[k++] = img.data[i]
      out[k++] = img.data[i + 1]
      out[k++] = img.data[i + 2]
    }
  }
  return out
}

/** Template centred on integer pixel (cx, cy); null if it's off the edge or featureless. */
export function makeTemplate(img: Pixels, cx: number, cy: number, r: number): Template | null {
  const values = patch(img, cx, cy, r)
  return values && normalize(values) ? { r, values } : null
}

/** Blend a little of the latest appearance into the template, to follow gradual changes. */
export function evolveTemplate(t: Template, img: Pixels, cx: number, cy: number, rate: number): Template {
  const fresh = makeTemplate(img, cx, cy, t.r)
  if (!fresh) return t
  const values = new Float32Array(t.values.length)
  for (let i = 0; i < values.length; i++) values[i] = (1 - rate) * t.values[i] + rate * fresh.values[i]
  return normalize(values) ? { r: t.r, values } : t
}

/**
 * Best normalized-cross-correlation match of `t` with its centre within `radius` px of `around`.
 * `img` may be a crop; `origin` is the crop's top-left in full-image px.
 */
export function findTemplate(img: Pixels, t: Template, around: Vec2, radius: number, origin: Vec2 = { x: 0, y: 0 }): Match | null {
  const { r, values } = t
  const n = values.length
  const cx0 = Math.round(around.x - origin.x)
  const cy0 = Math.round(around.y - origin.y)
  const x0 = Math.max(r, cx0 - radius)
  const x1 = Math.min(img.width - 1 - r, cx0 + radius)
  const y0 = Math.max(r, cy0 - radius)
  const y1 = Math.min(img.height - 1 - r, cy0 + radius)
  if (x0 > x1 || y0 > y1) return null

  const w = x1 - x0 + 1
  const scores = new Float32Array(w * (y1 - y0 + 1)).fill(-1)
  const size = 2 * r + 1
  let best = -2
  let bx = 0
  let by = 0
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      // NCC = Σ t·p / |p - mean(p)|, since t is zero-mean and unit-norm.
      let dot = 0
      let sum = 0
      let sumSq = 0
      let k = 0
      for (let y = cy - r; y <= cy + r; y++) {
        let i = (y * img.width + cx - r) * 4
        for (let x = 0; x < size; x++, i += 4) {
          for (let c = 0; c < 3; c++) {
            const p = img.data[i + c]
            dot += values[k++] * p
            sum += p
            sumSq += p * p
          }
        }
      }
      const varSum = sumSq - (sum * sum) / n
      const score = varSum > 1e-6 ? dot / Math.sqrt(varSum) : 0
      scores[(cy - y0) * w + (cx - x0)] = score
      if (score > best) {
        best = score
        bx = cx
        by = cy
      }
    }
  }

  // Parabolic sub-pixel refinement around the peak.
  const at = (x: number, y: number) =>
    x < x0 || x > x1 || y < y0 || y > y1 ? null : scores[(y - y0) * w + (x - x0)]
  const refine = (a: number | null, b: number, c: number | null) => {
    if (a === null || c === null) return 0
    const d = a - 2 * b + c
    return d < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d))) : 0
  }
  return {
    x: bx + refine(at(bx - 1, by), best, at(bx + 1, by)) + origin.x,
    y: by + refine(at(bx, by - 1), best, at(bx, by + 1)) + origin.y,
    score: best,
  }
}

/** Template radius suited to a video's size. */
export function defaultTemplateRadius(width: number, height: number): number {
  return Math.round(Math.max(6, Math.min(24, Math.min(width, height) * 0.025)))
}
