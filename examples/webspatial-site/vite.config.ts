import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { spatialCompat } from '@spatial-compat/webspatial/vite'
import { defineConfig } from 'vite'

// Shown on the page, so that a tester can tell which build a browser has loaded.
const time = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' })
const commit = execSync('git rev-parse --short HEAD').toString().trim()
const label = process.env.BUILD_LABEL ?? ''

export default defineConfig({
  define: { __BUILD__: JSON.stringify(`${label}${time}（${commit}）`) },
  base: './', // Works at a domain root and below a path such as GitHub Pages.
  plugins: [spatialCompat(), react({ jsxImportSource: '@webspatial/react-sdk' })],
  build: {
    rollupOptions: { input: ['index.html', 'detail.html'] },
  },
})
