import { expect, test } from '@playwright/test'
import { PREVIEW_URL } from '../playwright.config.ts'

// Runs against `vite preview` of the production build, where the service worker exists.
test('works offline once installed', async ({ page, context }) => {
  await page.goto(PREVIEW_URL)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Analyze motion in a video' })).toBeVisible()
  await page.getByRole('button', { name: 'Try a sample' }).click()
  await expect(page.getByTestId('frame-readout')).toContainText('/ 42')
})
