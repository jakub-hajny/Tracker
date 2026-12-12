import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

interface Vec2 {
  x: number
  y: number
}

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))
const MP4 = fileURLToPath(new URL('../public/samples/projectile.mp4', import.meta.url))
const truth = JSON.parse(readFileSync(fixture('projectile.json'), 'utf8')) as {
  width: number
  height: number
  fps: number
  frames: number
  g: number
  bar: { a: Vec2; b: Vec2 }
  balls: Vec2[]
}

async function openVideo(page: Page, path: string) {
  await page.getByTestId('video-input').setInputFiles(path)
  await expect(page.getByTestId('frame-readout')).toContainText('frame 0')
}

async function toScreen(page: Page, p: Vec2, videoWidth = truth.width): Promise<Vec2> {
  const box = (await page.locator('.stage').boundingBox())!
  const scale = box.width / videoWidth
  return { x: box.x + p.x * scale, y: box.y + p.y * scale }
}

/** True when the canvas shows the orange ball at image point p. */
async function ballAt(page: Page, p: Vec2): Promise<boolean> {
  return page.getByTestId('frame-canvas').evaluate((c: HTMLCanvasElement, { x, y }) => {
    const [r, g, b] = c.getContext('2d')!.getImageData(Math.round(x), Math.round(y), 1, 1).data
    return r > 200 && g > 100 && g < 180 && b < 90
  }, p)
}

async function goToFrame(page: Page, frame: number) {
  await page.getByRole('slider', { name: 'Frame' }).fill(String(frame))
  await expect(page.getByTestId('frame-readout')).toContainText(`frame ${frame} `)
}

async function drag(page: Page, from: Vec2, to: Vec2) {
  const a = await toScreen(page, from)
  const b = await toScreen(page, to)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 })
  await page.mouse.move(b.x, b.y, { steps: 4 })
  await page.mouse.up()
}

/** Least-squares y = c0 + c1 t + c2 t². */
function quadraticFit(ts: number[], ys: number[]): [number, number, number] {
  const S = (k: number) => ts.reduce((s, t) => s + t ** k, 0)
  const Sy = (k: number) => ts.reduce((s, t, i) => s + t ** k * ys[i], 0)
  const A = [
    [S(0), S(1), S(2)],
    [S(1), S(2), S(3)],
    [S(2), S(3), S(4)],
  ]
  const b = [Sy(0), Sy(1), Sy(2)]
  const det = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  const D = det(A)
  const col = (j: number) => A.map((row, i) => row.map((v, k) => (k === j ? b[i] : v)))
  return [det(col(0)) / D, det(col(1)) / D, det(col(2)) / D]
}

test('steps to exact frames, including backwards and across keyframes', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, MP4)
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await page.getByRole('tab', { name: 'Setup' }).click()
  await expect(page.getByText('WebCodecs (avc1.')).toBeVisible()

  for (const f of [0, 1, 2, 9, 10, 11, 25, 42, 41, 17, 3, 30, 29]) {
    await goToFrame(page, f)
    await expect.poll(() => ballAt(page, truth.balls[f]), { message: `ball visible at frame ${f}` }).toBe(true)
    // The ball moves ≥10 px per frame, so two frames away it must not be there.
    for (const other of [f - 2, f + 2]) {
      if (other >= 0 && other < truth.frames) expect(await ballAt(page, truth.balls[other])).toBe(false)
    }
  }
})

test('shows every frame of open-GOP HEVC, like iPhone video', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, fixture('projectile-opengop.mp4'))
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  // Frames 9–11, 21–23 and 33–35 are decoded after the next keyframe but shown before it.
  // Jump to them cold, step through them both ways, then play every frame forwards.
  const order = [33, 9, 23, 10, 35, 11, 22, 21, 34, 8, 12, 13, 24, 23, 22, 21, 20]
  const forward = Array.from({ length: truth.frames }, (_, f) => f)
  for (const f of [...order, ...forward]) {
    if (f === 0 || f !== order.at(-1)) await goToFrame(page, f)
    await expect.poll(() => ballAt(page, truth.balls[f]), { message: `ball visible at frame ${f}` }).toBe(true)
  }
  for (let f = 41; f >= 0; f--) {
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByTestId('frame-readout')).toContainText(`frame ${f} `)
    await expect.poll(() => ballAt(page, truth.balls[f]), { message: `ball visible stepping back to ${f}` }).toBe(true)
  }
})

test('calibrate, mark a projectile, and recover g; survives a reload', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, MP4)

  // Drag the calibration stick onto the 1 m reference bar.
  const w = truth.width
  const h = truth.height
  await drag(page, { x: w / 3, y: h * 0.85 }, truth.bar.a)
  await drag(page, { x: (w * 2) / 3, y: h * 0.85 }, truth.bar.b)
  await expect(page.getByTestId('stick-length')).toHaveValue('1')
  await page.getByRole('tab', { name: 'Setup' }).click()
  await expect(page.getByText('100.00 px per m')).toBeVisible()
  await page.getByRole('tab', { name: 'Analysis' }).click()

  // Mark the ball in every frame; each click advances one frame.
  await page.getByRole('button', { name: 'Mark' }).click()
  for (let f = 0; f < truth.frames; f++) {
    const p = await toScreen(page, truth.balls[f])
    await page.mouse.click(p.x, p.y)
  }
  await expect(page.getByTestId('frame-readout')).toContainText('frame 42 ')

  const readTable = () =>
    page.getByTestId('data-table').locator('tbody tr').evaluateAll((rows) =>
      rows.map((r) => {
        const cell = (k: string) => {
          const text = r.querySelector(`[data-var="${k}"]`)!.textContent!
          return text === '—' ? null : Number(text)
        }
        return { t: cell('t')!, x: cell('x'), y: cell('y'), vx: cell('vx'), ay: cell('ay') }
      }),
    )
  const rows = await readTable()
  expect(rows).toHaveLength(truth.frames)
  expect(rows.every((r) => r.x !== null && r.y !== null)).toBe(true)

  const [, vy0, halfA] = quadraticFit(
    rows.map((r) => r.t),
    rows.map((r) => r.y!),
  )
  expect(2 * halfA).toBeCloseTo(-truth.g, 1)
  expect(vy0).toBeCloseTo(7, 1)
  const inner = rows.slice(1, -1)
  const meanAy = inner.reduce((s, r) => s + r.ay!, 0) / inner.length
  const meanVx = inner.reduce((s, r) => s + r.vx!, 0) / inner.length
  expect(meanAy).toBeGreaterThan(-truth.g - 0.3)
  expect(meanAy).toBeLessThan(-truth.g + 0.3)
  expect(meanVx).toBeCloseTo(3, 1)

  // Undo removes the last mark; redo restores it.
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await readTable()).at(-1)!.x).toBeNull()
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(async () => (await readTable()).at(-1)!.x).not.toBeNull()

  // Autosave + stored video bring the whole session back.
  await page.waitForTimeout(800)
  await page.reload()
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await expect.poll(async () => (await readTable()).filter((r) => r.x !== null).length).toBe(truth.frames)
  await expect(page.getByTestId('stick-length')).toHaveValue('1')
})

test('autotracks the projectile from a single mark', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, MP4)
  await drag(page, { x: truth.width / 3, y: truth.height * 0.85 }, truth.bar.a)
  await drag(page, { x: (truth.width * 2) / 3, y: truth.height * 0.85 }, truth.bar.b)

  await page.getByRole('button', { name: 'Mark', exact: true }).click()
  const p0 = await toScreen(page, truth.balls[0])
  await page.mouse.click(p0.x, p0.y)
  await page.keyboard.press('Home')
  await page.getByRole('button', { name: 'Autotrack', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('through 42 frames')
  await expect(page.getByTestId('frame-readout')).toContainText('frame 42 ')

  const rows = await page.getByTestId('data-table').locator('tbody tr').evaluateAll((trs) =>
    trs.map((r) => ({
      t: Number(r.querySelector('[data-var="t"]')!.textContent),
      y: r.querySelector('[data-var="y"]')!.textContent!,
    })),
  )
  expect(rows.every((r) => r.y !== '—')).toBe(true)
  const [, vy0, halfA] = quadraticFit(
    rows.map((r) => r.t),
    rows.map((r) => Number(r.y)),
  )
  expect(2 * halfA).toBeCloseTo(-truth.g, 1)
  expect(vy0).toBeCloseTo(7, 1)

  // The whole run is one undo step, leaving the hand-placed point.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.getByTestId('data-table').locator('[data-var="x"]:not(.missing)')).toHaveCount(1)
})

test('opens WebM through the <video> fallback', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, fixture('projectile.webm'))
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await page.getByRole('tab', { name: 'Setup' }).click()
  await expect(page.getByText('Browser video element')).toBeVisible()
  for (const f of [10, 3, 30]) {
    await goToFrame(page, f)
    await expect.poll(() => ballAt(page, truth.balls[f])).toBe(true)
  }
})

test('applies rotation metadata like phones record it', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, fixture('projectile-rotated.mp4'))
  await page.getByRole('tab', { name: 'Setup' }).click()
  await expect(page.getByText('480 × 640')).toBeVisible()
  // Rotated 90° clockwise: raw (x, y) is displayed at (H − y, x).
  for (const f of [0, 20]) {
    await goToFrame(page, f)
    const raw = truth.balls[f]
    await expect.poll(() => ballAt(page, { x: truth.height - raw.y, y: raw.x })).toBe(true)
  }
})

test('fits a parabola to the projectile and recovers g', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, MP4)
  await drag(page, { x: truth.width / 3, y: truth.height * 0.85 }, truth.bar.a)
  await drag(page, { x: (truth.width * 2) / 3, y: truth.height * 0.85 }, truth.bar.b)
  await page.getByRole('button', { name: 'Mark', exact: true }).click()
  const p0 = await toScreen(page, truth.balls[0])
  await page.mouse.click(p0.x, p0.y)
  await page.keyboard.press('Home')
  await page.getByRole('button', { name: 'Autotrack', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('through 42 frames')

  // The second plot shows y against t.
  const plot = page.locator('.plot').nth(1)
  await plot.getByLabel('Fit').selectOption('quadratic')
  const readout = plot.getByTestId('fit-readout')
  await expect(readout).toContainText('y = A·t² + B·t + C')
  await expect(readout).toContainText('m/s²')
  await expect(readout).toContainText('n = 43')
  await expect(plot.getByTestId('fit-curve')).toBeVisible()
  const param = async (name: string) => {
    const text = (await readout.locator(`[data-param="${name}"]`).innerText()).replace('−', '-')
    return Number(text.match(/=\s*(-?[\d.e+-]+)/)![1])
  }
  expect(2 * (await param('A'))).toBeCloseTo(-truth.g, 1)
  expect(await param('B')).toBeCloseTo(7, 1)
  expect(await param('r2')).toBeGreaterThan(0.999)

  // Dragging across the left half fits only those points.
  const box = (await plot.getByRole('img').boundingBox())!
  await page.mouse.move(box.x + 50, box.y + 60)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + 60, { steps: 6 })
  await page.mouse.up()
  const n = Number((await readout.innerText()).match(/n = (\d+)/)![1])
  expect(n).toBeGreaterThan(10)
  expect(n).toBeLessThan(30)
  expect(2 * (await param('A'))).toBeCloseTo(-truth.g, 0)
  await readout.getByRole('button', { name: 'Range' }).click()
  await expect(readout).toContainText('n = 43')

  // A plain click still jumps to that point's frame.
  const first = await plot.locator('circle').first().boundingBox()
  await page.mouse.click(first!.x + first!.width / 2, first!.y + first!.height / 2)
  await expect(page.getByTestId('frame-readout')).toContainText('frame 0 ')
})

test('draws velocity and acceleration vectors on the video', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, MP4)
  await drag(page, { x: truth.width / 3, y: truth.height * 0.85 }, truth.bar.a)
  await drag(page, { x: (truth.width * 2) / 3, y: truth.height * 0.85 }, truth.bar.b)
  await page.getByRole('button', { name: 'Mark', exact: true }).click()
  const p0 = await toScreen(page, truth.balls[0])
  await page.mouse.click(p0.x, p0.y)
  await page.keyboard.press('Home')
  await page.getByRole('button', { name: 'Autotrack', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('through 42 frames')
  await page.keyboard.press('Escape')
  await goToFrame(page, 10)

  const arrow = (kind: string) =>
    page.locator(`[data-vector="${kind}"]`).first().locator('line').first().evaluate((l) => {
      const n = (a: string) => Number(l.getAttribute(a))
      return { x1: n('x1'), y1: n('y1'), dx: n('x2') - n('x1'), dy: n('y2') - n('y1') }
    })

  await expect(page.locator('[data-vector]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Velocity vectors' }).click()
  await page.getByRole('button', { name: 'Acceleration vectors' }).click()
  await expect(page.locator('[data-vector="velocity"]')).toHaveCount(1)

  // Both start at the ball. Velocity at t = 1/3 s is (3, 7 − 9.8/3) m/s; image y points down.
  const v = await arrow('velocity')
  expect(v.x1).toBeCloseTo(truth.balls[10].x, -1)
  expect(v.y1).toBeCloseTo(truth.balls[10].y, -1)
  const vy = 7 - truth.g * (10 / truth.fps)
  expect(Math.atan2(-v.dy, v.dx)).toBeCloseTo(Math.atan2(vy, 3), 1)
  // Acceleration points straight down.
  const a = await arrow('acceleration')
  expect(Math.atan2(-a.dy, a.dx)).toBeCloseTo(-Math.PI / 2, 1)

  // The length slider scales the arrows.
  const before = Math.hypot(v.dx, v.dy)
  await page.getByRole('tab', { name: 'Setup' }).click()
  await page.getByLabel('Length', { exact: true }).fill('1')
  await expect.poll(async () => {
    const w = await arrow('velocity')
    return Math.hypot(w.dx, w.dy) / before
  }).toBeGreaterThan(1.8)

  // A motion diagram puts one arrow on every frame that has a velocity.
  await page.getByLabel('At every marked frame').check()
  await expect(page.locator('[data-vector="velocity"]')).toHaveCount(truth.frames - 2)
})

test('computes momentum and energy from the track mass and g', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, MP4)
  await drag(page, { x: truth.width / 3, y: truth.height * 0.85 }, truth.bar.a)
  await drag(page, { x: (truth.width * 2) / 3, y: truth.height * 0.85 }, truth.bar.b)
  await page.getByRole('button', { name: 'Mark', exact: true }).click()
  for (let f = 0; f < truth.frames; f++) {
    const p = await toScreen(page, truth.balls[f])
    await page.mouse.click(p.x, p.y)
  }
  await page.keyboard.press('Escape')

  await page.getByRole('tab', { name: 'Setup' }).click()
  const mass = page.getByLabel('Mass of mass 1')
  await mass.fill('0.5')
  await mass.press('Enter')
  const gravity = page.getByLabel('Gravity', { exact: true })
  await gravity.fill('9.8')
  await gravity.press('Enter')
  await page.getByRole('tab', { name: 'Analysis' }).click()

  const table = page.getByTestId('data-table')
  await expect(table.locator('thead')).toContainText('kg·m/s')
  await expect(table.locator('thead')).toContainText('J')
  const column = (key: string) =>
    table.locator(`tbody [data-var="${key}"]`).evaluateAll((cells) =>
      cells.map((c) => (c.textContent === '—' ? null : Number(c.textContent!.replace('−', '-')))),
    )
  const inner = <T,>(xs: T[]) => xs.slice(1, -1) as Exclude<T, null>[]

  // Momentum along x is m·vₓ = 0.5 · 3.
  for (const px of inner(await column('px'))) expect(px).toBeCloseTo(1.5, 1)
  // Kinetic and potential energy trade off; the total stays put.
  const E = inner(await column('E'))
  const K = inner(await column('K'))
  const U = inner(await column('U'))
  const mean = E.reduce((s, e) => s + e, 0) / E.length
  for (const e of E) expect(Math.abs(e - mean) / mean).toBeLessThan(0.02)
  expect(Math.max(...K) - Math.min(...K)).toBeGreaterThan(0.5)
  expect(Math.max(...U) - Math.min(...U)).toBeGreaterThan(0.5)

  // Doubling the mass doubles the kinetic energy.
  const k10 = K[9]
  await page.getByRole('tab', { name: 'Setup' }).click()
  await mass.fill('1')
  await mass.press('Enter')
  await page.getByRole('tab', { name: 'Analysis' }).click()
  await expect.poll(async () => inner(await column('K'))[9] / k10).toBeCloseTo(2, 2)
})

test('autotracks backward from a mark on the last frame', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, MP4)
  await drag(page, { x: truth.width / 3, y: truth.height * 0.85 }, truth.bar.a)
  await drag(page, { x: (truth.width * 2) / 3, y: truth.height * 0.85 }, truth.bar.b)

  // Mark only the last frame, then track back to the start.
  await page.keyboard.press('End')
  await expect(page.getByTestId('frame-readout')).toContainText('frame 42 ')
  await page.getByRole('button', { name: 'Mark', exact: true }).click()
  const last = await toScreen(page, truth.balls[42])
  await page.mouse.click(last.x, last.y)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Autotrack backward' }).click()
  await expect(page.getByRole('status')).toContainText('backward through 42 frames')
  await expect(page.getByTestId('frame-readout')).toContainText('frame 0 ')

  const rows = await page.getByTestId('data-table').locator('tbody tr').evaluateAll((trs) =>
    trs.map((r) => ({
      t: Number(r.querySelector('[data-var="t"]')!.textContent),
      y: r.querySelector('[data-var="y"]')!.textContent!,
    })),
  )
  expect(rows.every((r) => r.y !== '—')).toBe(true)
  const [, vy0, halfA] = quadraticFit(
    rows.map((r) => r.t),
    rows.map((r) => Number(r.y.replace('−', '-'))),
  )
  expect(2 * halfA).toBeCloseTo(-truth.g, 1)
  expect(vy0).toBeCloseTo(7, 1)

  // One undo step removes the whole run; ⇧A runs it again.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.getByTestId('data-table').locator('[data-var="x"]:not(.missing)')).toHaveCount(1)
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+A')
  await expect(page.getByRole('status')).toContainText('backward through 42 frames')

  // Nothing lies before the first frame.
  await page.keyboard.press('Shift+A')
  await expect(page.getByRole('status')).toContainText('first frame of the clip')
})

test('defines data functions and uses them in the table, plots and CSV', async ({ page }) => {
  await page.goto('/')
  await openVideo(page, MP4)
  await drag(page, { x: truth.width / 3, y: truth.height * 0.85 }, truth.bar.a)
  await drag(page, { x: (truth.width * 2) / 3, y: truth.height * 0.85 }, truth.bar.b)
  await page.getByRole('button', { name: 'Mark', exact: true }).click()
  for (let f = 0; f < truth.frames; f++) {
    const p = await toScreen(page, truth.balls[f])
    await page.mouse.click(p.x, p.y)
  }
  await page.keyboard.press('Escape')

  await page.getByRole('tab', { name: 'Setup' }).click()
  const mass = page.getByLabel('Mass of mass 1')
  await mass.fill('0.5')
  await mass.press('Enter')

  // Fy = m·ay, the net vertical force.
  await page.getByRole('button', { name: 'Add' }).nth(1).click()
  const name = page.getByLabel('Function name')
  await name.fill('Fy')
  await name.press('Enter')
  await page.getByLabel('Expression for Fy').fill('m * ay')
  await page.getByLabel('Expression for Fy').press('Enter')
  await page.getByLabel('Unit of Fy').fill('N')
  await page.getByLabel('Unit of Fy').press('Enter')

  // A second function built on the first, then a mistake and its fix.
  await page.getByRole('button', { name: 'Add' }).nth(1).click()
  await page.getByLabel('Function name').nth(1).fill('ratio')
  await page.getByLabel('Function name').nth(1).press('Enter')
  const ratio = page.getByLabel('Expression for ratio')
  await ratio.fill('Fy / (m * g')
  await ratio.press('Enter')
  await expect(page.getByRole('alert')).toContainText('Missing “)”')
  await ratio.fill('Fy / (m * g)')
  await ratio.press('Enter')
  await expect(page.getByRole('alert')).toHaveCount(0)

  await page.getByRole('tab', { name: 'Analysis' }).click()
  const table = page.getByTestId('data-table')
  await expect(table.locator('thead')).toContainText('Fy')
  await expect(table.locator('thead')).toContainText('N')
  const column = (key: string) =>
    table.locator(`tbody [data-var="${key}"]`).evaluateAll((cells) =>
      cells.map((c) => (c.textContent === '—' ? null : Number(c.textContent!.replace('−', '-')))),
    )
  const fy = (await column('Fy')).slice(1, -1) as number[]
  for (const v of fy) expect(v).toBeCloseTo(-0.5 * truth.g, 1)
  // g is 9.81 by default and the clip uses 9.8, so the ratio is just under −1.
  for (const v of (await column('ratio')).slice(1, -1) as number[]) expect(v).toBeCloseTo(-1, 1)
  expect((await column('Fy'))[0]).toBeNull()

  // Functions are plot variables, and fits know their unit.
  const plot = page.locator('.plot').nth(1)
  await plot.getByLabel('Y variable').selectOption('Fy')
  await plot.getByLabel('Fit').selectOption('linear')
  await expect(plot.getByTestId('fit-readout')).toContainText('Fy = A·t + B')
  await expect(plot.getByTestId('fit-readout')).toContainText('N/s')

  // CSV export includes them.
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'CSV' }).click()
  const csv = await (await (await download).createReadStream()).toArray()
  expect(Buffer.concat(csv).toString().split('\n')[0]).toContain(',Fy (N),ratio')

  // They are saved with the project.
  await page.waitForTimeout(800)
  await page.reload()
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await expect(page.getByTestId('data-table').locator('thead')).toContainText('ratio')

  // Deleting Fy breaks ratio, which says why, and the plot falls back to y.
  await page.getByRole('tab', { name: 'Setup' }).click()
  await page.getByRole('button', { name: 'Delete Fy' }).click()
  await expect(page.getByRole('alert')).toContainText('Unknown variable Fy')
  await page.getByRole('tab', { name: 'Analysis' }).click()
  await expect(page.getByTestId('data-table').locator('thead')).not.toContainText('ratio')
})
