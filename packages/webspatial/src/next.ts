import { createRequire } from 'node:module'
import { join, relative, sep } from 'node:path'
import { SpatialCompatWebpackPlugin } from './webpack'

type Config = Record<string, any>
type ConfigFunction = (phase: string, context: any) => Config | Promise<Config>

const PACKAGE = 'webspatial-compat'

/** The file behind an import of the project, in the only form Turbopack takes: relative to the project. */
function fileOf(source: string): string {
  const project = process.cwd()
  const path = relative(project, createRequire(join(project, 'package.json')).resolve(source))
  return `./${path.split(sep).join('/')}`
}

/**
 * Turbopack's aliases know no importer and also apply within this package. It
 * therefore names the originals `#official/…`, which are pointed at their files
 * here. The official packages use `core-sdk` themselves, so for that one the
 * application's own files are rewritten instead.
 */
function forTurbopack(given: Config = {}): Config {
  const aliases: Record<string, string> = {}
  for (const path of ['', '/jsx-runtime', '/jsx-dev-runtime', '/experimental']) {
    try {
      aliases[`#official/react-sdk${path}`] = fileOf(`@webspatial/react-sdk${path}`)
    } catch (error) {
      if (path !== '/experimental') throw error
      continue // SDK 1.x has none.
    }
    for (const variant of ['', '/web', '/default']) {
      aliases[`@webspatial/react-sdk${variant}${path}`] = `${PACKAGE}/react${path}`
    }
  }
  const pattern = '*.{js,jsx,mjs,ts,tsx}'
  const before = given.rules?.[pattern]
  return {
    ...given,
    resolveAlias: { ...aliases, ...given.resolveAlias },
    rules: {
      ...given.rules,
      [pattern]: [
        ...(before === undefined ? [] : Array.isArray(before) ? before : [before]),
        {
          condition: { all: [{ not: 'foreign' }, { not: { path: /node_modules/ } }, { content: /['"]@webspatial\/core-sdk['"]/ }] },
          loaders: [`${PACKAGE}/next-loader`],
        },
      ],
    },
  }
}

function extend(config: Config): Config {
  return {
    ...config,
    // The Pages Router leaves packages out of its server bundle, and with them the
    // redirection: server and browser would then render different markup.
    transpilePackages: [...new Set([...(config.transpilePackages ?? []), '@webspatial/react-sdk'])],
    turbopack: forTurbopack(config.turbopack),
    webpack(given: Config, context: any) {
      const result = typeof config.webpack === 'function' ? config.webpack(given, context) : given
      result.plugins = [...(result.plugins ?? []), new SpatialCompatWebpackPlugin()]
      return result
    },
  }
}

/** Wraps the configuration in `next.config.js`, for both Turbopack and webpack. */
export function withSpatialCompat<T extends object | ConfigFunction>(config: T = {} as T): T {
  if (typeof config !== 'function') return extend(config) as T
  return (async (phase: string, context: any) =>
    extend(await (config as ConfigFunction)(phase, context))) as unknown as T
}

export default withSpatialCompat
