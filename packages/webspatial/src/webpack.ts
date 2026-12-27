import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { redirect } from './redirect'

const own = dirname(fileURLToPath(import.meta.url))

interface Resolving {
  request: string
  contextInfo: { issuer: string }
  dependencies: { request?: string }[]
}

/** The parts of a webpack 5 compiler used here, so that webpack is no dependency. */
interface Compiler {
  hooks: {
    normalModuleFactory: {
      tap(name: string, run: (factory: {
        hooks: { beforeResolve: { tap(name: string, run: (data: Resolving) => void): void } }
      }) => void): void
    }
  }
}

/** Does for webpack what `spatialCompat()` does for Vite. */
export class SpatialCompatWebpackPlugin {
  apply(compiler: Compiler) {
    compiler.hooks.normalModuleFactory.tap('spatial-compat', factory => {
      factory.hooks.beforeResolve.tap('spatial-compat', data => {
        const target = redirect(data.request, data.contextInfo.issuer, own)
        if (!target) return
        data.request = target
        // `externals`, which Next.js uses on the server, are decided by these.
        for (const dependency of data.dependencies) dependency.request = target
      })
    })
  }
}

export default SpatialCompatWebpackPlugin
