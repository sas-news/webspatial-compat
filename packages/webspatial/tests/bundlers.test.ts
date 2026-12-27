import { expect, it } from 'vitest'
import { withSpatialCompat } from '../src/next'
import loader from '../src/next-loader'
import { SpatialCompatWebpackPlugin } from '../src/webpack'

/** What the webpack plugin makes of an import. */
function request(source: string, issuer = '/app/page.tsx') {
  const data = { request: source, contextInfo: { issuer }, dependencies: [{ request: source }] }
  new SpatialCompatWebpackPlugin().apply({
    hooks: {
      normalModuleFactory: {
        tap: (_name, run) => run({ hooks: { beforeResolve: { tap: (_plugin, change) => change(data) } } }),
      },
    },
  })
  // Next.js decides by the dependency what stays outside of the server bundle.
  expect(data.dependencies[0]!.request).toBe(data.request)
  return data.request
}

it('redirects imports of the SDK in webpack', () => {
  expect(request('@webspatial/react-sdk')).toBe('@spatial-compat/webspatial/react')
  expect(request('@webspatial/react-sdk/jsx-runtime')).toBe('@spatial-compat/webspatial/react/jsx-runtime')
  expect(request('@webspatial/core-sdk')).toBe('@spatial-compat/webspatial/core-sdk')
  expect(request('@webspatial/core-sdk', '/app/node_modules/@webspatial/react-sdk/dist/index.js')).toBe('@webspatial/core-sdk')
  expect(request('react')).toBe('react')
})

it('keeps what the configuration of Next.js already has', () => {
  const own = { condition: 'foreign', loaders: ['own'] }
  const config: any = withSpatialCompat({
    basePath: '/x',
    transpilePackages: ['other'],
    turbopack: { resolveAlias: { a: 'b' }, rules: { '*.svg': own, '*.{js,jsx,mjs,ts,tsx}': own } },
    webpack: (given: any) => ({ ...given, plugins: ['own'] }),
  })
  expect(config.basePath).toBe('/x')
  expect(config.transpilePackages).toEqual(['other', '@webspatial/react-sdk'])
  expect(config.turbopack.resolveAlias).toMatchObject({ a: 'b', '@webspatial/react-sdk': '@spatial-compat/webspatial/react' })
  expect(config.turbopack.rules['*.svg']).toBe(own)
  expect(config.turbopack.rules['*.{js,jsx,mjs,ts,tsx}']).toHaveLength(2)
  expect(config.webpack({}, {}).plugins).toEqual(['own', expect.any(SpatialCompatWebpackPlugin)])
})

it('accepts a configuration function', async () => {
  const config: any = await (withSpatialCompat(async (phase: string) => ({ phase })) as any)('build', {})
  expect(config.phase).toBe('build')
  expect(config.turbopack).toBeDefined()
})

it('rewrites only imports of the core SDK', () => {
  expect(loader(`import { Spatial } from '@webspatial/core-sdk'\nimport x from "@webspatial/core-sdk/runtime"`))
    .toBe(`import { Spatial } from '@spatial-compat/webspatial/core-sdk'\nimport x from "@webspatial/core-sdk/runtime"`)
})
