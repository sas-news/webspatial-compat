import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [{
    // A client boundary only works as a file of its own.
    name: 'client-boundary',
    enforce: 'pre',
    resolveId: (source, importer) =>
      (importer && source === './client' ? { id: '#client', external: true } : null),
  }],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    lib: {
      entry: {
        index: new URL('./src/index.ts', import.meta.url).pathname,
        'core-sdk': new URL('./src/core-sdk.ts', import.meta.url).pathname,
        'react/index': new URL('./src/react/index.ts', import.meta.url).pathname,
        'react/jsx-runtime': new URL('./src/react/jsx-runtime.ts', import.meta.url).pathname,
        'react/jsx-dev-runtime': new URL('./src/react/jsx-dev-runtime.ts', import.meta.url)
          .pathname,
        ...Object.fromEntries(
          ['react/client', 'react/experimental', 'react/index.server', 'react/jsx-runtime.server', 'react/jsx-dev-runtime.server',
            'webpack', 'next', 'next-loader']
            .map(name => [name, new URL(`./src/${name}.ts`, import.meta.url).pathname]),
        ),
        vite: new URL('./src/vite.ts', import.meta.url).pathname,
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      // Consumers resolve Three from the declared runtime dependency. Keeping
      // it external here leaves its import inside the lazy WebXR chunk.
      external: [/^three(\/|$)/, /^react(-dom)?(\/|$)/, /^@webspatial\//, /^node:/],
      output: {
        // Turbopack's aliases know no importer; see src/next.ts.
        paths: id => id.replace(/^@webspatial\/(react-sdk|core-sdk)/, '#official/$1'),
        chunkFileNames: 'chunks/[name]-[hash].js',
      },
    },
  },
})
