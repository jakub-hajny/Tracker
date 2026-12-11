import { defineConfig } from '@playwright/test'

const DEV_PORT = 5199
const PREVIEW_PORT = 5198
export const PREVIEW_URL = `http://localhost:${PREVIEW_PORT}`

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${DEV_PORT}`,
    // Branded Chrome ships the H.264 decoder that open-source Chromium builds lack.
    channel: 'chrome',
    viewport: { width: 1400, height: 900 },
  },
  webServer: [
    {
      command: `npx vite --port ${DEV_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${DEV_PORT}`,
      reuseExistingServer: !process.env.CI,
    },
    {
      // Serves the last `npm run build`; `npm run test:e2e` builds first.
      command: `npx vite preview --port ${PREVIEW_PORT} --strictPort`,
      url: PREVIEW_URL,
      reuseExistingServer: !process.env.CI,
    },
  ],
})
