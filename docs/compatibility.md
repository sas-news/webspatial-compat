# Compatibility with the WebSpatial API

Based on `@webspatial/react-sdk` 2.0.0. "Checked" refers to Chromium with an emulated Quest 2, not to a headset; [What was tested](testing.md) lists what ran on one.

- **automatic**: covered by `npm run test:xr` or `npm run test:demo`
- **by eye**: looked right
- **no**: written, but never verified

| API | Supported | Checked | Difference |
| --- | --- | --- | --- |
| `enable-xr` attribute, `style.enableXr`, `__enableXr__` | yes | automatic (attribute) | Shadows outside the element are cut |
| `--xr-back` | yes | automatic | |
| 3D `transform`, `transform-origin` | yes | automatic | |
| `--xr-background-material` | approximated | by eye | Translucent colour, no blur |
| `--xr-depth` | yes | automatic | Default: the shorter side of the plane |
| `enable-xr-monitor` | not needed | | Changes are always followed |
| `onSpatialTap`, `onSpatialDrag*` | yes | automatic | `isTrusted` is `false` |
| `onSpatialRotate*`, `onSpatialMagnify*` | yes | automatic | Both hands hold the same element |
| `spatialEventOptions.constrainedToAxis` | yes | automatic (z) | |
| `initScene` with `window.open` | yes | automatic | Uses `type`, `defaultSize` and, for windows, `resizability`; up to six windows |
| `xr_spatial_scene` in the manifest | partly | automatic | `default_size`, `resizability` and their `overrides`; not world scaling, alignment or baseplates |
| Links, `target="_blank"` | yes | automatic | Same origin only |
| `<Reality>`, Box, Sphere, Material | yes | automatic | Children are mounted during a session only |
| Plane, Cone, Cylinder, Texture | yes | no | |
| `ModelAsset`, `ModelEntity` | yes | by eye (USDZ) | |
| `<Model>` | yes | automatic (GLB) | `play()`, `pause()`, `currentTime` are unverified; USDZ by eye through `ModelEntity` only |
| `<Model stagemode="orbit">` | yes | automatic | |
| `<Model poster>`, `loading="lazy"` | yes | poster by eye, lazy no | Lazy models load within half a window of being seen |
| `AttachmentAsset`, `AttachmentEntity` | yes | automatic | Forms of SDK 1.x and 2.x; `vh` and similar refer to the page |
| Entity `rotation` | yes | by eye | Degrees, as the SDK does |
| `useMetrics`, `convertCoordinate` | yes | no | |
| `WebSpatialRuntime.supports()` | yes | no | True during a session, for supported features only |
| `Spatial.runInSpatialWeb()` | yes | by eye | True during a session; needs one of the bundler plugins |
| `useAnimation` with `xr-animation` | yes | automatic | Fading does not fade 3D content; it disappears at 0 |
| `useEntityAnimation` with `animation` | yes | automatic | Takes the commands of 2.0 (`cancel`) and those announced for later (`stop`, `reset`, `finish`, `set`). Not on `AttachmentEntity` |
| `xrOffsetBack`, `xrClientDepth` | yes | automatic | On spatial elements during a session, as numbers |
| `window.xrInnerDepth`, `xrOuterDepth` | yes | automatic (windows) | The depth of a volume, 0 for a window |
| `xr_main_scene` in the manifest | no | | Not possible from a browser |
