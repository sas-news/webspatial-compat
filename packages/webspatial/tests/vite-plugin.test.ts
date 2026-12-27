import { expect, it } from 'vitest'
import { spatialCompat } from '../src/vite'

const { resolveId } = spatialCompat()
const file = (source: string) => resolveId(source, '/app/src/main.tsx')?.split('/').slice(-2).join('/') ?? null

it('stands in for every entry point of the SDK, also those SDK 1.x plugins rewrite to', () => {
  for (const base of ['@webspatial/react-sdk', '@webspatial/react-sdk/web', '@webspatial/react-sdk/default']) {
    expect(file(base)).toBe('react/index.js')
    expect(file(`${base}/jsx-runtime`)).toBe('react/jsx-runtime.js')
    expect(file(`${base}/jsx-dev-runtime`)).toBe('react/jsx-dev-runtime.js')
  }
})

it('stands in for the core SDK, except where the official packages use it', () => {
  expect(file('@webspatial/core-sdk')).toBe('src/core-sdk.js')
  expect(resolveId('@webspatial/core-sdk', '/app/node_modules/@webspatial/react-sdk/dist/index.js')).toBeNull()
})

it('leaves other packages alone', () => {
  expect(file('@webspatial/react-sdk/other')).toBeNull()
  expect(file('react/jsx-runtime')).toBeNull()
})
