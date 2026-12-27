import { withSpatialCompat } from '@spatial-compat/webspatial/next'

/** @type {import('next').NextConfig} */
export default withSpatialCompat({
  reactStrictMode: true,
  // A static site; one folder per bundler, so that both can be checked.
  output: 'export',
  trailingSlash: true,
  distDir: process.env.BUNDLER ? `dist-${process.env.BUNDLER}` : '.next',
  basePath: process.env.BASE_PATH || undefined,
  env: { BASE_PATH: process.env.BASE_PATH ?? '', BUILD: process.env.BUILD ?? '' },
})
