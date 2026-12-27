# webspatial-compat

Shows [WebSpatial](https://webspatial.dev) sites in space on XR browsers that have no WebSpatial Runtime, using WebXR. It is meant for any headset whose browser has WebXR; so far it has been tried on a Meta Quest 2. Your components stay as they are.

[日本語](README.ja.md) · [Demo](https://sas-news.github.io/webspatial-compat/)

> **Experimental, and only partly confirmed on a real headset.** See [what was tested](https://github.com/sas-news/webspatial-compat/blob/main/docs/testing.md).

## What happens where

| Browser | Behaviour |
| --- | --- |
| Has the official WebSpatial Runtime | Nothing is changed; the official SDK does its work |
| Supports WebXR `immersive-vr` | One "VR" button at the bottom right. The page changes nothing until it is pressed |
| Any other | No button; Three.js and the XR code are not loaded |

The page is not turned into one flat picture. Every spatial element becomes a plane of its own, with its depth and transform, and input goes to the real DOM elements.

## Setup

Needs `@webspatial/react-sdk` 1.7+ or 2.x and React 18+. The site must be served over HTTPS or from `localhost`.

**Install.** The package is not on npm yet. Build it from source, then install the file in your project:

```sh
git clone https://github.com/sas-news/webspatial-compat && cd webspatial-compat
npm install && npm run build
npm pack -w webspatial-compat   # writes webspatial-compat-0.0.0.tgz
cd ../your-site && npm install ../webspatial-compat/webspatial-compat-0.0.0.tgz
```

**1. Start it** once, in the browser:

```ts
import { SpatialCompat } from 'webspatial-compat'

SpatialCompat.initialize({ fallback: 'webxr', showEnterButton: true })
```

**2. Add the plugin for your bundler.** It puts this package in front of `@webspatial/react-sdk`.

### Vite

```ts
import react from '@vitejs/plugin-react'
import { spatialCompat } from 'webspatial-compat/vite'

export default defineConfig({
  plugins: [spatialCompat(), react({ jsxImportSource: '@webspatial/react-sdk' })],
})
```

Works together with the official `@webspatial/vite-plugin`.

### Next.js

```js
// next.config.mjs
import { withSpatialCompat } from 'webspatial-compat/next'

export default withSpatialCompat({ /* your configuration */ })
```

`tsconfig.json` needs `"jsxImportSource": "@webspatial/react-sdk"`, as for the SDK itself. Start the package in a Client Component that is part of the layout:

```tsx
'use client'
import { useEffect } from 'react'
import { SpatialCompat } from 'webspatial-compat'

let started = false
export function StartCompat() {
  useEffect(() => {
    if (started) return // Strict Mode runs effects twice.
    started = true
    void SpatialCompat.initialize({ fallback: 'webxr', showEnterButton: true })
  }, [])
  return null
}
```

- App Router and Pages Router, Turbopack and webpack.
- `enable-xr` also works on HTML elements and Client Components written in Server Components. On a Server Component itself it has no effect; put it on an element inside.
- `next/link` navigation stays inside the session.
- Run `next` from the project's folder. With `next dev other/folder`, Turbopack does not find the SDK.
- Combining it with the official `@webspatial/next-plugin` (SDK 1.x) is untested.

### webpack

```js
const { SpatialCompatWebpackPlugin } = require('webspatial-compat/webpack')

module.exports = {
  plugins: [new SpatialCompatWebpackPlugin()],
  module: {
    rules: [
      // SDK 2.0.0 itself does not build with webpack without this.
      { test: /@webspatial.core-sdk/, resolve: { fullySpecified: false } },
    ],
  },
}
```

### Without React

Elements with `--xr-back` or `--xr-background-material` in their CSS are found by themselves; no plugin is needed.

## Controls

| Input | Action |
| --- | --- |
| Trigger or pinch | Click and tap; hold and move to scroll, or to drag where the site supports it |
| Thumbstick | Scrolls the window pointed at; while holding a window, moves and scales it |
| Grip, or the bar below a window | Moves the window; the place is remembered |
| Both grips on one window | Scales the window |
| Scrollbar at the right | Shows the position; drag it, or press beside the thumb to jump |
| ← → ↻ above | Back, forward, reload |
| ✕ below | Closes this window; the last one ends the session |
| MR / VR below | Shows or hides the room, where the headset can |
| Text field | Opens a keyboard in the scene. Hold a key and move up for digits and accents; hold the space bar and move sideways for the text cursor |

## API

`initialize(options)` resolves to a controller.

| Option | Default | Meaning |
| --- | --- | --- |
| `fallback` | none | Only `'webxr'` turns the package on |
| `showEnterButton` | `false` | Shows the button. Browsers with `navigator.xr.offerSession()` are also asked to show one in their own interface |
| `buttonLabel` | `VR` | Its text |
| `modes` | none | `['vr']`, `['mr']` or both: one button for each instead of a single one |
| `root` | `document.body` | Element that receives the button, to place it in your layout |
| `spatial.distance` | `1.4` | Metres to the first window |
| `spatial.windowScale` | `1.6` | Relative to 1360 px = 1 m |
| `spatial.surroundings` | last choice, at first `'room'` | `'room'` or `'virtual'` |
| `spatial.page` | `'auto'` | `'live'` shows the page as it is, `'reopen'` opens its URL again as a spatial page. `'auto'` does so only if the page asked the SDK whether it runs in WebSpatial |
| `spatial.keyboard` | `'auto'` | `'built-in'` or `'system'` |
| `spatial.pixelRatio`, `resolutionScale`, `foveation` | automatic | Fix the quality instead of adapting it to the frame rate |
| `spatial.background` | automatic | Colour of the surroundings |
| `spatial.rememberPlacement` | `true` | Keeps positions in `localStorage` |
| `spatial.cssDiscovery` | `true` | Finds elements that are spatial only by CSS |
| `spatial.onIssue`, `spatial.onEvent` | none | Reports what could not be reproduced, and what happened |

| Controller | Meaning |
| --- | --- |
| `start()`, `end()`, `destroy()` | Call `start()` from a click. `{ mode: 'vr' }` or `{ mode: 'mr' }` picks one |
| `modes` | What this device can do |
| `getState()`, `subscribe()` | State of the session |
| `getScenes()` | Open windows |
| `getDiagnostics()` | Frame rate and timings; never contains what was typed |
| `getCompatibilityIssues()` | What could not be reproduced on this page |

Style the button with `button.spatial-compat-button { … }`, or leave out `showEnterButton` and call `start()` from your own.

## Supported parts of WebSpatial

[The full table](https://github.com/sas-news/webspatial-compat/blob/main/docs/compatibility.md) says how each was checked.

- `enable-xr` in all its forms, `--xr-back`, `--xr-depth`, 3D `transform`
- `onSpatialTap`, `onSpatialDrag*`, `onSpatialRotate*`, `onSpatialMagnify*`
- `<Model>` and `<Reality>` with primitives, materials, textures, GLB and USDZ models, attachments
- `initScene` with `window.open`, links, up to six windows
- `useMetrics`, `convertCoordinate`, `WebSpatialRuntime.supports()`

Approximated: `--xr-background-material` is a translucent colour without blur.

Missing: `useAnimation` and `useEntityAnimation` (`xr-animation` is ignored), `window.xrInnerDepth`, `xrOffsetBack`, `xrClientDepth`, `xr_main_scene` of the manifest.

## Limitations

The most important ones; [the full list](https://github.com/sas-news/webspatial-compat/blob/main/docs/limitations.md):

- Pages of another origin cannot be shown; images, fonts and videos need CORS. The CSP must allow `data:` in `img-src`.
- Changes of the page are painted as images, so animations and videos are less smooth, and heavy pages are slow.
- Text cannot be selected or copied. Fullscreen, clipboard and file pickers may refuse the events.

## Licence

MIT. Parts by others are listed in `THIRD-PARTY-LICENSES.txt`.
