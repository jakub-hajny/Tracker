// Renders a synthetic projectile video with known physics, used as the in-app sample
// and as the E2E fixture. Requires ffmpeg on PATH.
//
//   node scripts/make-fixture.mjs
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'

const W = 640
const H = 480
const FPS = 30
const FRAMES = 43
const PX_PER_M = 100
const G = 9.8
const V0 = { x: 3, y: 7 } // m/s
const START = { x: 80, y: 400 } // px
const BAR = { a: { x: 60, y: 450 }, b: { x: 160, y: 450 } } // 1 m

export function ballAt(frame) {
  const t = frame / FPS
  return {
    x: START.x + PX_PER_M * V0.x * t,
    y: START.y - PX_PER_M * (V0.y * t - (G / 2) * t * t),
  }
}

// Seven-segment digits so frames can be identified by eye without a font.
const SEGMENTS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg']

function render(frame) {
  const buf = Buffer.alloc(W * H * 3)
  const px = (x, y, r, g, b) => {
    x = Math.round(x)
    y = Math.round(y)
    if (x < 0 || y < 0 || x >= W || y >= H) return
    const i = (y * W + x) * 3
    buf[i] = r
    buf[i + 1] = g
    buf[i + 2] = b
  }
  const rect = (x0, y0, w, h, c) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) px(x, y, ...c)
  }

  for (let y = 0; y < H; y++) {
    const shade = 34 + Math.round((y / H) * 18)
    for (let x = 0; x < W; x++) {
      const grid = x % 50 === 0 || y % 50 === 0
      px(x, y, shade + (grid ? 10 : 0), shade + 2 + (grid ? 10 : 0), shade + 8 + (grid ? 10 : 0))
    }
  }
  rect(0, 411, W, 2, [120, 124, 134]) // floor
  rect(BAR.a.x, BAR.a.y - 2, BAR.b.x - BAR.a.x + 1, 4, [240, 240, 240])
  rect(BAR.a.x - 1, BAR.a.y - 10, 3, 20, [240, 240, 240])
  rect(BAR.b.x - 1, BAR.b.y - 10, 3, 20, [240, 240, 240])

  const ball = ballAt(frame)
  for (let dy = -11; dy <= 11; dy++)
    for (let dx = -11; dx <= 11; dx++) if (dx * dx + dy * dy <= 110) px(ball.x + dx, ball.y + dy, 255, 140, 30)

  String(frame)
    .padStart(3, '0')
    .split('')
    .forEach((d, i) => {
      const x = 16 + i * 26
      const y = 14
      const on = SEGMENTS[Number(d)]
      const c = [235, 235, 235]
      if (on.includes('a')) rect(x + 3, y, 14, 3, c)
      if (on.includes('b')) rect(x + 17, y + 3, 3, 14, c)
      if (on.includes('c')) rect(x + 17, y + 20, 3, 14, c)
      if (on.includes('d')) rect(x + 3, y + 34, 14, 3, c)
      if (on.includes('e')) rect(x, y + 20, 3, 14, c)
      if (on.includes('f')) rect(x, y + 3, 3, 14, c)
      if (on.includes('g')) rect(x + 3, y + 17, 14, 3, c)
    })
  return buf
}

function encode(out, codecArgs) {
  const frames = Buffer.concat(Array.from({ length: FRAMES }, (_, f) => render(f)))
  const args = ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', ...codecArgs, out]
  const res = spawnSync('ffmpeg', args, { input: frames, stdio: ['pipe', 'inherit', 'inherit'] })
  if (res.status !== 0) throw new Error(`ffmpeg failed for ${out}`)
  console.log('wrote', out)
}

mkdirSync('public/samples', { recursive: true })
mkdirSync('e2e/fixtures', { recursive: true })

// H.264 with B-frames and short GOPs, to exercise reordering and keyframe seeking.
encode('public/samples/projectile.mp4', [
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-bf', '2', '-g', '10',
  '-crf', '20', '-movflags', '+faststart',
])
// HEVC with open GOPs like iPhones record: frames after each keyframe in decode order are shown
// before it and reference the previous group, so seeking must start one keyframe earlier.
encode('e2e/fixtures/projectile-opengop.mp4', [
  '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-crf', '20',
  '-x265-params', 'log-level=error:keyint=12:min-keyint=12:open-gop=1:bframes=3:b-adapt=0:scenecut=0',
])
// VP9 WebM goes through the <video> fallback.
encode('e2e/fixtures/projectile.webm', ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-b:v', '600k', '-g', '10'])
// Same H.264 stream tagged as rotated 90°, as phones record portrait video.
spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-display_rotation:v:0', '-90', '-i', 'public/samples/projectile.mp4', '-c', 'copy', 'e2e/fixtures/projectile-rotated.mp4'], { stdio: 'inherit' })
console.log('wrote e2e/fixtures/projectile-rotated.mp4')

// A Tracker (.trk) project for the sample, in the XML that OSP Tracker writes, and a .trz package
// with the video. Marks every other frame from frame 0, so step numbers and frame numbers differ.
const ORIGIN = { x: START.x, y: START.y }
const prop = (name, type, value) => `<property name="${name}" type="${type}">${value}</property>`
const obj = (cls, body) => `<object class="${cls}">\n${body}\n</object>`
const objProp = (name, cls, body) => `<property name="${name}" type="object">\n${obj(cls, body)}\n</property>`
const color = (r, g, b) =>
  objProp('color', 'java.awt.Color', [prop('red', 'int', r), prop('green', 'int', g), prop('blue', 'int', b), prop('alpha', 'int', 255)].join('\n'))
const T = 'org.opensourcephysics.cabrillo.tracker'
const M = 'org.opensourcephysics.media.core'
const marks = Array.from({ length: FRAMES }, (_, f) => f).filter((f) => f % 2 === 0)
const trk = `<?xml version="1.0" encoding="UTF-8"?>
${obj(`${T}.TrackerPanel`, [
  prop('semantic_version', 'string', '6.1.3'),
  prop('width', 'double', W.toFixed(1)),
  prop('height', 'double', H.toFixed(1)),
  prop('description', 'string', '<![CDATA[A ball thrown at (3, 7) m/s & falling with g = 9.8 m/s². <Synthetic.>]]>'),
  objProp('videoclip', `${M}.VideoClip`, [
    objProp('video', 'org.opensourcephysics.media.ffmpeg.FFMPegVideo', prop('path', 'string', 'videos/projectile.mp4')),
    prop('video_framecount', 'int', FRAMES),
    prop('startframe', 'int', 0),
    prop('stepsize', 'int', 2),
    prop('stepcount', 'int', marks.length),
    prop('starttime', 'double', '0.0'),
  ].join('\n')),
  objProp('clipcontrol', `${M}.ClipControl`, [prop('rate', 'double', '1.0'), prop('delta_t', 'double', (1000 / FPS).toString()), prop('frame', 'int', 0)].join('\n')),
  objProp('coords', `${M}.ImageCoordSystem`, [
    prop('fixedorigin', 'boolean', 'true'),
    prop('fixedangle', 'boolean', 'true'),
    prop('fixedscale', 'boolean', 'true'),
    prop('locked', 'boolean', 'false'),
    `<property name="framedata" type="array" class="[L${M}.ImageCoordSystem$FrameData;">`,
    `<property name="[0]" type="object">`,
    obj(`${M}.ImageCoordSystem$FrameData`, [
      prop('xorigin', 'double', ORIGIN.x), prop('yorigin', 'double', ORIGIN.y), prop('angle', 'double', '0.0'),
      prop('xscale', 'double', PX_PER_M.toFixed(1)), prop('yscale', 'double', PX_PER_M.toFixed(1)),
    ].join('\n')),
    '</property>',
    '</property>',
  ].join('\n')),
  prop('length_unit', 'string', 'm'),
  prop('mass_unit', 'string', 'kg'),
  '<property name="tracks" type="collection" class="java.util.ArrayList">',
  `<property name="item" type="object">\n${obj(`${T}.CoordAxes`, prop('name', 'string', 'axes'))}\n</property>`,
  `<property name="item" type="object">\n${obj(`${T}.TapeMeasure`, [
    prop('name', 'string', 'calibration stick'),
    color(0, 200, 120),
    prop('readonly', 'boolean', 'false'),
    prop('stickmode', 'boolean', 'true'),
    `<property name="framedata" type="array" class="[L${T}.TapeMeasure$FrameData;">`,
    `<property name="[0]" type="object">`,
    obj(`${T}.TapeMeasure$FrameData`, [prop('x1', 'double', BAR.a.x), prop('y1', 'double', BAR.a.y), prop('x2', 'double', BAR.b.x), prop('y2', 'double', BAR.b.y)].join('\n')),
    '</property>',
    '</property>',
    '<property name="worldlengths" type="array" class="[Ljava.lang.Double;">',
    prop('[0]', 'double', '1.0'),
    '</property>',
  ].join('\n'))}\n</property>`,
  `<property name="item" type="object">\n${obj(`${T}.PointMass`, [
    prop('mass', 'double', '0.2'),
    prop('name', 'string', 'ball &amp; spin'),
    color(51, 255, 0),
    `<property name="framedata" type="array" class="[L${T}.PointMass$FrameData;">`,
    ...marks.map((f) => {
      const b = ballAt(f)
      return `<property name="[${f}]" type="object">\n${obj(`${T}.PointMass$FrameData`, [prop('x', 'double', b.x), prop('y', 'double', b.y)].join('\n'))}\n</property>`
    }),
    '</property>',
    '<property name="keyFrames" type="array" class="[I">',
    prop('array', 'string', `{${marks.join(',')}}`),
    '</property>',
  ].join('\n'))}\n</property>`,
  `<property name="item" type="object">\n${obj(`${T}.Protractor`, prop('name', 'string', 'protractor'))}\n</property>`,
  '</property>',
].join('\n'))}
`
writeFileSync('e2e/fixtures/projectile.trk', trk)
console.log('wrote e2e/fixtures/projectile.trk')
mkdirSync('e2e/fixtures/trz/videos', { recursive: true })
writeFileSync('e2e/fixtures/trz/projectile.trk', trk)
copyFileSync('public/samples/projectile.mp4', 'e2e/fixtures/trz/videos/projectile.mp4')
writeFileSync('e2e/fixtures/trz/projectile_info.html', '<html><body>Synthetic projectile</body></html>\n')
rmSync('e2e/fixtures/projectile.trz', { force: true })
// -X: no extra file attributes, so the archive only changes when its contents do.
const zipped = spawnSync('zip', ['-q', '-X', '-r', '../projectile.trz', '.'], { cwd: 'e2e/fixtures/trz', stdio: 'inherit' })
if (zipped.status !== 0) throw new Error('zip failed')
rmSync('e2e/fixtures/trz', { recursive: true })
console.log('wrote e2e/fixtures/projectile.trz')

writeFileSync(
  'e2e/fixtures/projectile.json',
  JSON.stringify(
    { width: W, height: H, fps: FPS, frames: FRAMES, pxPerM: PX_PER_M, g: G, bar: BAR, balls: Array.from({ length: FRAMES }, (_, f) => ballAt(f)) },
    null,
    2,
  ) + '\n',
)
console.log('wrote e2e/fixtures/projectile.json')
