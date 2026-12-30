# What was tested

As of 2026-12-31.

## On a headset

One Quest 2 with its standard browser (OculusBrowser 158), using earlier builds of the test site:

| Works | Notes |
| --- | --- |
| Entering and leaving | Leaving crashed in early builds; fixed |
| Buttons, checkboxes, sliders, links | |
| Scrolling | Slow on heavy pages |
| 3D boxes, models | Heavy models load slowly |
| Moving and scaling windows, a second window | |
| Hand tracking | |
| Seeing the room | |
| Text cursor, sliders that follow the hand | |
| The Next.js sample | |
| Animations of elements and entities, turning a model by hand | |
| Resizing a window by its corner | |
| Typing with the built-in keyboard | The headset's own keyboard delivered no text |

The built-in keyboard was also reported to work in Wolvic.

**Not yet on a headset:** `loading="lazy"` of `<Model>`, memory use, heat, and any other model than the Quest 2.

**Never:** an actual WebSpatial Runtime. Only its detection was tested, with an imitated user agent.

## In an emulator

`npm run test:xr`, `test:demo` and `test:next` run the built sites in Chromium with an emulated Quest 2 ([IWER](https://github.com/meta-quest/immersive-web-emulation-runtime)). They press buttons through controller rays, type, drag, scroll, open windows and leave. An emulator does not show speed, comfort or the behaviour of the real browser.

| Framework | SDK | React |
| --- | --- | --- |
| Vite 8 | 2.0.0 | 19 |
| Vite 6 | 1.x | 18 |
| Next.js 16, Turbopack and webpack | 2.0.0 and 1.7 | 19 |
| Next.js 15, webpack | 1.7 | 18 |
| webpack 5 | 2.0.0 | 19 |

Two [sites by others](../examples/other-sites/README.md) also ran with the package added.
