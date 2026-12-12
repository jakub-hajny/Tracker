/**
 * Import of Open Source Physics Tracker projects (.trk, XML written by OSP's XMLControl).
 * Brings over the clip, coordinate system, calibration and point-mass tracks.
 */
import { emptyProject, PROJECT_VERSION, type Project, type Track, type Vec2 } from './project'

// ---------- Minimal XML reader ----------

export interface XmlElement {
  tag: string
  attrs: Record<string, string>
  children: XmlElement[]
  text: string
}

export class TrkError extends Error {}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    return ENTITIES[e] ?? m
  })
}

/** Parses well-formed XML into elements; enough for XMLControl files. */
export function parseXml(src: string): XmlElement {
  let i = 0
  const fail = (msg: string): never => {
    throw new TrkError(`Not a readable Tracker file: ${msg} near character ${i}.`)
  }

  function skipMisc() {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++
      if (src.startsWith('<?', i)) i = src.indexOf('?>', i) + 2 || fail('unterminated declaration')
      else if (src.startsWith('<!--', i)) i = src.indexOf('-->', i) + 3 || fail('unterminated comment')
      else if (src.startsWith('<!DOCTYPE', i)) i = src.indexOf('>', i) + 1 || fail('unterminated doctype')
      else return
    }
  }

  function element(): XmlElement {
    if (src[i] !== '<') fail('expected an element')
    i++
    const tagMatch = /^[^\s/>]+/.exec(src.slice(i, i + 200))
    if (!tagMatch) return fail('expected a tag name')
    const tag = tagMatch[0]
    i += tag.length
    const attrs: Record<string, string> = {}
    for (;;) {
      while (/\s/.test(src[i])) i++
      if (src.startsWith('/>', i)) {
        i += 2
        return { tag, attrs, children: [], text: '' }
      }
      if (src[i] === '>') {
        i++
        break
      }
      const attr = /^([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/.exec(src.slice(i, i + 4000))
      if (!attr) fail('bad attribute')
      attrs[attr![1]] = decode(attr![3] ?? attr![4])
      i += attr![0].length
    }
    const children: XmlElement[] = []
    let text = ''
    for (;;) {
      if (i >= src.length) fail(`unclosed <${tag}>`)
      if (src.startsWith('</', i)) {
        const end = src.indexOf('>', i)
        if (src.slice(i + 2, end).trim() !== tag) fail(`mismatched </${src.slice(i + 2, end)}>`)
        i = end + 1
        return { tag, attrs, children, text }
      }
      if (src.startsWith('<![CDATA[', i)) {
        const end = src.indexOf(']]>', i)
        if (end < 0) fail('unterminated CDATA')
        text += src.slice(i + 9, end)
        i = end + 3
      } else if (src.startsWith('<!--', i)) {
        i = src.indexOf('-->', i) + 3 || fail('unterminated comment')
      } else if (src[i] === '<') {
        children.push(element())
      } else {
        const next = src.indexOf('<', i)
        text += decode(src.slice(i, next < 0 ? src.length : next))
        i = next < 0 ? src.length : next
      }
    }
  }

  skipMisc()
  const root = element()
  return root
}

// ---------- XMLControl structure ----------

/** An OSP `<object class="…">` with its `<property name="…">` children. */
class Obj {
  readonly cls: string
  private el: XmlElement
  constructor(el: XmlElement) {
    this.el = el
    this.cls = el.attrs.class ?? ''
  }
  private prop(name: string): XmlElement | undefined {
    return this.el.children.find((c) => c.tag === 'property' && c.attrs.name === name)
  }
  string(name: string): string | undefined {
    const p = this.prop(name)
    return p && !p.children.length ? p.text : undefined
  }
  number(name: string): number | undefined {
    const s = this.string(name)
    const v = s === undefined ? NaN : Number(s)
    return Number.isFinite(v) ? v : undefined
  }
  bool(name: string): boolean | undefined {
    const s = this.string(name)
    return s === 'true' ? true : s === 'false' ? false : undefined
  }
  object(name: string): Obj | undefined {
    const inner = this.prop(name)?.children.find((c) => c.tag === 'object')
    return inner && new Obj(inner)
  }
  /** Entries of an object array, keyed by their `[n]` index; null entries are simply absent. */
  indexed(name: string): Map<number, Obj> {
    const out = new Map<number, Obj>()
    for (const c of this.prop(name)?.children ?? []) {
      const m = /^\[(\d+)\]$/.exec(c.attrs.name ?? '')
      const inner = c.children.find((x) => x.tag === 'object')
      if (m && inner) out.set(Number(m[1]), new Obj(inner))
    }
    return out
  }
  /** Items of a collection property. */
  items(name: string): Obj[] {
    return (this.prop(name)?.children ?? [])
      .map((c) => c.children.find((x) => x.tag === 'object'))
      .filter((x): x is XmlElement => !!x)
      .map((x) => new Obj(x))
  }
}

const shortClass = (cls: string) => cls.slice(cls.lastIndexOf('.') + 1)

function colorHex(o: Obj | undefined): string | null {
  if (!o) return null
  const c = ['red', 'green', 'blue'].map((k) => o.number(k))
  if (c.some((v) => v === undefined)) return null
  return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v!))).toString(16).padStart(2, '0')).join('')
}

/** A round length (1, 2 or 5 × 10ⁿ) near `target`, for a stand-in calibration stick. */
function niceLength(target: number): number {
  const mag = 10 ** Math.floor(Math.log10(target))
  return [1, 2, 5, 10].map((m) => m * mag).reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a))
}

// ---------- Conversion ----------

export interface TrkImport {
  project: Project
  /** The video path as written in the file, e.g. `videos/ball.mp4`. */
  videoPath: string | null
  /** True when the video is an image sequence, which this app can't open. */
  imageSequence: boolean
  /** Tracks of kinds this app doesn't have, e.g. "protractor (Protractor)". */
  skipped: string[]
}

const TRACK_COLORS = ['#e5484d', '#3e63dd', '#30a46c', '#f76b15', '#8e4ec6', '#12a594']

export function importTrk(xml: string, fileName = 'Tracker project'): TrkImport {
  const root = new Obj(parseXml(xml))
  if (!root.cls.endsWith('.TrackerPanel')) throw new TrkError('This is not a Tracker project (.trk) file.')

  const project = emptyProject()
  project.version = PROJECT_VERSION
  project.name = fileName.replace(/\.(trk|trz)$/i, '')
  const width = root.number('width') ?? 640
  const height = root.number('height') ?? 480

  // Clip: Tracker counts steps; this app stores the end frame.
  const clipObj = root.object('videoclip')
  const startFrame = Math.max(0, Math.round(clipObj?.number('startframe') ?? 0))
  const stepSize = Math.max(1, Math.round(clipObj?.number('stepsize') ?? 1))
  const stepCount = Math.max(1, Math.round(clipObj?.number('stepcount') ?? 1))
  const endFrame = startFrame + stepSize * (stepCount - 1)
  // Tracker's frame duration in ms: its time base, including any slow-motion rate the user set.
  const deltaT = root.object('clipcontrol')?.number('delta_t') ?? clipObj?.object('video')?.number('delta_t')
  const fps = deltaT && deltaT > 0 ? Number((1000 / deltaT).toPrecision(10)) : null
  project.clip = { startFrame, endFrame, stepSize, fpsOverride: fps }

  const video = clipObj?.object('video')
  const videoPath = video?.string('path') ?? null
  const imageSequence = !!video && (shortClass(video.cls) === 'ImageVideo' || /\.(jpe?g|png|gif|bmp)$/i.test(videoPath ?? ''))
  if (videoPath) {
    project.video = {
      name: videoPath.slice(videoPath.lastIndexOf('/') + 1),
      // Unknown until the video is opened; matched by name meanwhile.
      size: 0,
      width,
      height,
      frameCount: endFrame + 1,
      fps: fps ?? 30,
    }
  }

  // Coordinate system: the first stored frame (frame 0 when origin, angle and scale are fixed).
  // Angle is degrees counterclockwise on screen, scale is image px per unit, as in this app.
  const coords = root.object('coords')?.indexed('framedata')
  const frame0 = coords && [...coords.entries()].sort((a, b) => a[0] - b[0])[0]?.[1]
  const origin: Vec2 = { x: frame0?.number('xorigin') ?? width / 2, y: frame0?.number('yorigin') ?? height / 2 }
  const angle = ((frame0?.number('angle') ?? 0) * Math.PI) / 180
  const scale = frame0?.number('xscale') ?? 1
  const units = root.string('length_unit')?.trim() || 'm'

  const tracks: Track[] = []
  const skipped: string[] = []
  let stick: Project['calibration']['stick'] | null = null

  for (const item of root.items('tracks')) {
    const kind = shortClass(item.cls)
    const name = item.string('name') ?? kind
    if (kind === 'PointMass') {
      const points: Track['points'] = {}
      for (const [n, fd] of item.indexed('framedata')) {
        const x = fd.number('x')
        const y = fd.number('y')
        if (x !== undefined && y !== undefined) points[n] = { x, y }
      }
      tracks.push({
        id: crypto.randomUUID(),
        name,
        color: colorHex(item.object('color')) ?? TRACK_COLORS[tracks.length % TRACK_COLORS.length],
        mass: item.number('mass') ?? 1,
        points,
      })
    } else if (kind === 'TapeMeasure' && item.bool('readonly') !== true && !stick) {
      // A calibration stick or tape: its ends become this app's stick.
      const fd = [...item.indexed('framedata').entries()].sort((a, b) => a[0] - b[0])[0]?.[1]
      const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k) => fd?.number(k))
      if ([x1, y1, x2, y2].every((v) => v !== undefined)) {
        const px = Math.hypot(x2! - x1!, y2! - y1!)
        // Rounded: px / scale gives 0.9999999999999997 for a 1 m stick.
        if (px > 0) stick = { a: { x: x1!, y: y1! }, b: { x: x2!, y: y2! }, length: Number((px / scale).toPrecision(9)) }
      }
    } else if (kind !== 'CoordAxes') {
      skipped.push(`${name} (${kind})`)
    }
  }

  if (!stick) {
    // No stick in the file: draw one that encodes the same scale.
    const length = niceLength((width * 0.3) / scale)
    const px = length * scale
    stick = { a: { x: width / 2 - px / 2, y: height * 0.85 }, b: { x: width / 2 + px / 2, y: height * 0.85 }, length }
  }

  project.calibration = { stick, units, origin, angle }
  project.tracks = tracks
  return { project, videoPath, imageSequence, skipped }
}
