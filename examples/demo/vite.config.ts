import react from '@vitejs/plugin-react'
import { spatialCompat } from 'webspatial-compat/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './', // Works at a domain root and below a path such as GitHub Pages.
  plugins: [spatialCompat(), react({ jsxImportSource: '@webspatial/react-sdk' })],
  build: { rollupOptions: { input: ['index.html', 'label.html', 'motion.html'] } },
})
