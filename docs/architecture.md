# How it works

In an immersive WebXR session the browser does not draw the DOM. So the page keeps running as it is, its appearance is copied into space plane by plane, and input is sent back to the DOM. React state, CSS and forms stay in the page.

The official native bridge, user agent and globals are never imitated.

## Steps

1. **Registration** (`src/react/`). The JSX runtime notes elements with `enable-xr` and their handlers in a registry on `window`. The official fallback would drop them.
2. **Capture** (`snapshot.ts`, `css.ts`, `resources.ts`). DOM and CSS become an SVG `foreignObject` and then an image. Pictures and fonts are embedded.
3. **Planes** (`layers.ts`, `dom-scene.ts`). The page and each spatial element get a plane. Planes that do not overlap share an image, and only changed images are painted again.
4. **Input** (`dom-pointer.ts`, `spatial-runtime.ts`). The point a ray hits on a plane leads to the DOM element there, which receives pointer, mouse, click and wheel events. Spatial events call the registered handlers.
5. **3D** (`content3d.ts`). Three.js draws `<Model>` and `<Reality>`.
6. **Windows** (`page-hooks.ts`, `spatial-runtime.ts`). Further pages of the same origin run in hidden iframes, one per window.

`window.open`, `requestAnimationFrame` and pointer capture are replaced only during a session and restored afterwards.

## Bundlers

The site keeps importing `@webspatial/react-sdk`. A plugin points those imports at `@spatial-compat/webspatial/react`, which re-exports the SDK with some parts replaced. Imports from inside the SDK and from this package still reach the original, through `#official/…` in `package.json`.

## Units

1360 CSS px are one metre, as in the SDK, times `windowScale`. Planes use CSS px with y down; 3D content uses metres with y up.

## The XR session

Three.js gets the real `XRSession`; `new XRWebGLLayer()` rejects one wrapped in a `Proxy`. To leave no frames behind, only `requestAnimationFrame` of the session this package started is overridden.
