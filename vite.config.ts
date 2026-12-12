import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  // Tracker packages (zip) used as test fixtures.
  assetsInclude: ['**/*.trz'],
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Tracker — video motion analysis',
        short_name: 'Tracker',
        description: 'Analyze motion in videos: calibrate, track objects frame by frame, and plot their kinematics.',
        theme_color: '#3e63dd',
        background_color: '#111317',
        display: 'standalone',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
        file_handlers: [{ action: '/', accept: { 'video/*': ['.mp4', '.mov', '.m4v', '.webm'] } }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,mp4}'],
      },
    }),
  ],
  test: {
    include: ['src/**/*.test.ts'],
  },
})
