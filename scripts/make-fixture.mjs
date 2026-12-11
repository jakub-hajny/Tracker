// Renders a synthetic projectile video with known physics, used as the in-app sample
// and as the E2E fixture. Requires ffmpeg on PATH.
//
//   node scripts/make-fixture.mjs
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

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

writeFileSync(
  'e2e/fixtures/projectile.json',
  JSON.stringify(
    { width: W, height: H, fps: FPS, frames: FRAMES, pxPerM: PX_PER_M, g: G, bar: BAR, balls: Array.from({ length: FRAMES }, (_, f) => ballAt(f)) },
    null,
    2,
  ) + '\n',
)
console.log('wrote e2e/fixtures/projectile.json')
