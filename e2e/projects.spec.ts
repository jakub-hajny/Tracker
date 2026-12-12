import { expect, test, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const MP4 = fileURLToPath(new URL('../public/samples/projectile.mp4', import.meta.url))
const WEBM = fileURLToPath(new URL('./fixtures/projectile.webm', import.meta.url))

async function openVideo(page: Page, path: string) {
  await page.getByTestId('video-input').setInputFiles(path)
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
}

const markedPoints = (page: Page) => page.getByTestId('data-table').locator('[data-var="x"]:not(.missing)')
const cards = (page: Page) => page.getByTestId('project-card')

test('keeps several projects: new, rename, reopen, duplicate, delete', async ({ page }) => {
  page.on('dialog', (d) => void d.accept())
  await page.goto('/')
  await openVideo(page, MP4)

  // Rename from the toolbar and mark one point.
  const title = page.getByRole('banner').getByLabel('Project name')
  await expect(title).toHaveValue('projectile')
  await title.fill('Throw 1')
  await title.press('Enter')
  await page.getByRole('button', { name: 'Mark', exact: true }).click()
  const box = (await page.locator('.stage').boundingBox())!
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3)
  await expect(markedPoints(page)).toHaveCount(1)

  // A new project returns home, with the first one under Recent projects.
  await page.getByRole('button', { name: 'File' }).click()
  await page.getByRole('menuitem', { name: 'New project' }).click()
  await expect(page.getByRole('heading', { name: 'Analyze motion in a video' })).toBeVisible()
  const recent = page.getByRole('region', { name: 'Recent projects' })
  await expect(recent.getByTestId('project-card')).toHaveCount(1)
  await expect(recent).toContainText('Throw 1')
  await expect(recent).toContainText('1 track · 1 pts')

  // A second video becomes a second project.
  await openVideo(page, WEBM)
  await expect(title).toHaveValue('projectile')

  // The Projects dialog lists both; duplicate and delete there.
  await page.keyboard.press('ControlOrMeta+Shift+o')
  const dialog = page.getByRole('dialog', { name: 'Projects' })
  await expect(dialog.getByTestId('project-card')).toHaveCount(2)
  await dialog.getByRole('button', { name: 'Actions for Throw 1' }).click()
  await dialog.getByRole('menuitem', { name: 'Duplicate' }).click()
  await expect(dialog.getByRole('button', { name: 'Open Throw 1 copy' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Actions for Throw 1 copy' }).click()
  await dialog.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(dialog.getByTestId('project-card')).toHaveCount(2)

  // Rename in the list, then search for it.
  await dialog.getByRole('button', { name: 'Actions for projectile' }).click()
  await dialog.getByRole('menuitem', { name: 'Rename' }).click()
  await dialog.getByLabel('Project name').fill('WebM throw')
  await dialog.getByLabel('Project name').press('Enter')
  await expect(title).toHaveValue('WebM throw')
  await dialog.getByLabel('Search projects').fill('throw 1')
  await expect(dialog.getByTestId('project-card')).toHaveCount(1)

  // Reopen the first project with its stored video and marks.
  await dialog.getByRole('button', { name: 'Open Throw 1' }).click()
  await expect(dialog).toBeHidden()
  await expect(title).toHaveValue('Throw 1')
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await expect(markedPoints(page)).toHaveCount(1)
  await page.getByRole('tab', { name: 'Setup' }).click()
  await expect(page.getByText('WebCodecs (avc1.')).toBeVisible()

  // The open project survives a reload.
  await page.reload()
  await expect(title).toHaveValue('Throw 1')
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await page.getByRole('button', { name: 'File' }).click()
  await page.getByRole('menuitem', { name: 'Projects…' }).click()
  await expect(cards(page)).toHaveCount(2)
  await expect(page.getByRole('dialog').locator('.thumb img')).toHaveCount(2)

  // Deleting the open project goes back home.
  await page.getByRole('dialog').getByRole('button', { name: 'Actions for Throw 1' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(page.getByRole('dialog').getByTestId('project-card')).toHaveCount(1)
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('heading', { name: 'Analyze motion in a video' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Recent projects' })).toContainText('WebM throw')
})

test('moves a session saved by the previous version into the library', async ({ page }) => {
  // A same-origin page without the app, so nothing holds the database open.
  await page.goto('/favicon.svg')
  // Rebuild the version 1 database: one project and its video in a key-value store.
  const project = {
    version: 1,
    name: 'Old session',
    video: { name: 'projectile.mp4', size: 0, width: 640, height: 480, frameCount: 43, fps: 30 },
    clip: { startFrame: 0, endFrame: 42, stepSize: 1, fpsOverride: null },
    calibration: { stick: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, length: 2 }, units: 'm', origin: { x: 1, y: 1 }, angle: 0 },
    tracks: [{ id: 't', name: 'ball', color: '#e5484d', mass: 1, points: { 0: { x: 10, y: 10 }, 1: { x: 12, y: 12 } } }],
  }
  await page.evaluate(async (project) => {
    const blob = await (await fetch('/samples/projectile.mp4')).blob()
    const file = new File([blob], 'projectile.mp4', { type: 'video/mp4' })
    project.video.size = file.size
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('tracker', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('kv')
      req.onsuccess = () => {
        const tx = req.result.transaction('kv', 'readwrite')
        tx.objectStore('kv').put(JSON.stringify(project), 'project')
        tx.objectStore('kv').put(file, 'video')
        tx.oncomplete = () => (req.result.close(), resolve())
        tx.onerror = () => reject(tx.error)
      }
      req.onerror = () => reject(req.error)
    })
  }, project)

  await page.goto('/')
  await expect(page.getByRole('banner').getByLabel('Project name')).toHaveValue('Old session')
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await expect(markedPoints(page)).toHaveCount(2)
})

test('a new project wins over a video that is still opening', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('video-input').setInputFiles(WEBM)
  await page.getByRole('button', { name: 'File' }).click()
  await page.getByRole('menuitem', { name: 'New project' }).click()
  await page.waitForTimeout(1500)
  await expect(page.getByRole('heading', { name: 'Analyze motion in a video' })).toBeVisible()
  await expect(page.getByRole('banner').getByLabel('Project name')).toHaveValue('Untitled')
})

const TRZ = fileURLToPath(new URL('./fixtures/projectile.trz', import.meta.url))
const TRK = fileURLToPath(new URL('./fixtures/projectile.trk', import.meta.url))

test('imports a Tracker .trz package with its video, ready to analyse', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('project-input').setInputFiles(TRZ)
  await expect(page.getByRole('status')).toContainText('Tracker project imported.')
  await expect(page.getByRole('status')).toContainText('Not brought over: protractor (Protractor).')
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await expect(page.getByRole('banner').getByLabel('Project name')).toHaveValue('projectile')

  // Marks on every other frame, from the step size of 2.
  await expect(markedPoints(page)).toHaveCount(22)
  const plot = page.locator('.plot').nth(1)
  await plot.getByLabel('Fit').selectOption('quadratic')
  const a = await plot.getByTestId('fit-readout').locator('[data-param="A"]').innerText()
  expect(2 * Number(a.replace('−', '-').match(/=\s*(-?[\d.]+)/)![1])).toBeCloseTo(-9.8, 1)

  await page.getByRole('tab', { name: 'Setup' }).click()
  await expect(page.getByLabel('Track name')).toHaveValue('ball & spin')
  await expect(page.getByLabel('Mass of ball & spin')).toHaveValue('0.2')
  await expect(page.getByText('100.00 px per m')).toBeVisible()

  // The packaged video is stored, so the project reopens after a reload.
  await page.waitForTimeout(800)
  await page.reload()
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
  await expect(markedPoints(page)).toHaveCount(22)
})

test('imports a .trk and attaches its video when opened', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('project-input').setInputFiles(TRK)
  await expect(page.getByRole('status')).toContainText('Now open its video, “projectile.mp4”.')
  await expect(page.getByRole('heading', { name: 'Open “projectile.mp4” to continue' })).toBeVisible()

  await openVideo(page, MP4)
  await expect(page.getByRole('banner').getByLabel('Project name')).toHaveValue('projectile')
  await expect(markedPoints(page)).toHaveCount(22)
  await page.keyboard.press('ControlOrMeta+Shift+o')
  await expect(page.getByRole('dialog').getByTestId('project-card')).toHaveCount(1)
})
