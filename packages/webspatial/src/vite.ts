import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { redirectPath } from './redirect'

const own = dirname(fileURLToPath(import.meta.url))

/** Structural type, so that no particular Vite major version is required. */
export interface SpatialCompatVitePlugin {
  name: string
  enforce: 'pre'
  config(): object
  resolveId(source: string, importer: string | undefined): string | null
}

/**
 * Puts the compatibility layer in front of `@webspatial/react-sdk` without any
 * change to application code. The layer itself still imports the original.
 */
export function spatialCompat(): SpatialCompatVitePlugin {
  return {
    name: 'spatial-compat',
    enforce: 'pre',
    config() {
      return {
        // Pre-bundling would resolve the SDK before this plugin sees the import,
        // and would duplicate the React modules the wrapper depends on.
        optimizeDeps: {
          exclude: ['@webspatial/react-sdk', '@webspatial/core-sdk', '@spatial-compat/webspatial'],
          include: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
        },
        resolve: { dedupe: ['react', 'react-dom'] },
      }
    },
    resolveId(source, importer) {
      const path = redirectPath(source, importer, own)
      return path && resolve(own, `${path === 'react' ? 'react/index' : path}.js`)
    },
  }
}

export default spatialCompat
