# Spatial Compat

Shows [WebSpatial](https://webspatial.dev) sites in space on headsets that have WebXR but no WebSpatial Runtime. It is meant for any headset whose browser has WebXR; so far it has been tried on a Meta Quest 2.

[**Demo**](https://sas-news.github.io/spatial-compat/) · [**Guide**](packages/webspatial/README.md) · [日本語](README.ja.md)

![The demo in an emulated headset: a page with an amethyst standing in front of it, on an added backdrop](docs/images/demo.png)

A WebSpatial site normally falls back to a flat page in such a browser. With this package it gets one button. Pressing it puts the site in space around you: every element marked `enable-xr` becomes a plane with its own depth, `<Model>` and `<Reality>` become 3D objects, and links open more windows. Input goes to the real page, so React state, forms and handlers work as they are.

Browsers without WebXR, and headsets that have the official Runtime, are left alone.

> **Experimental.** Windows, 3D, hand tracking and typing have worked on one Quest 2. Most other checks ran in an emulator, and none on an actual WebSpatial Runtime. See [what was tested](docs/testing.md) and the [limitations](docs/limitations.md). The package is not on npm yet.

## Quick start

```ts
// vite.config.ts
import { spatialCompat } from '@spatial-compat/webspatial/vite'

export default defineConfig({
  plugins: [spatialCompat(), react({ jsxImportSource: '@webspatial/react-sdk' })],
})
```

```ts
import { SpatialCompat } from '@spatial-compat/webspatial'

SpatialCompat.initialize({ fallback: 'webxr', showEnterButton: true })
```

The [guide](packages/webspatial/README.md) covers installing from source, Next.js, webpack, the controls and the API.

## Documentation

- [Compatibility with the WebSpatial API](docs/compatibility.md)
- [Limitations](docs/limitations.md)
- [How it works](docs/architecture.md)
- [What was tested](docs/testing.md)
- [Contributing](CONTRIBUTING.md)

## Licence

[MIT](LICENSE). An independent project, not affiliated with WebSpatial or Meta.
