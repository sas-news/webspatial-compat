# Contributing

Reports from real headsets are the most useful contribution, above all from models other than the Quest 2. Please use the [bug report form](https://github.com/sas-news/webspatial-compat/issues/new/choose).

## Development

Node.js 22.12 or later.

```sh
npm install
npx playwright install chromium
npm run typecheck
npm test              # unit tests
npm run test:built    # the built package
npm run test:demo     # the demo, in an emulated headset
npm run test:xr       # everything else in an emulated headset, a few minutes
npm run test:next     # the Next.js sample, with Turbopack and webpack
```

`CHROMIUM_PATH` selects another Chromium. `SHOTS=<absolute path>` saves pictures of the scene. An argument selects checks by name: `node examples/webspatial-site/scripts/verify-xr.mjs drag`.

To try a change on a headset, it needs HTTPS or a USB connection with `adb reverse tcp:5173 tcp:5173`, then `npm run dev -w webspatial-compat-example-demo` and `http://localhost:5173` in the headset's browser.

## Layout

- `packages/webspatial/`: the package; [how it works](docs/architecture.md)
- `examples/demo/`: the public demo. `npm run specimens` makes its models and pictures
- `examples/webspatial-site/`: test site for the automated checks, in Japanese
- `examples/next-site/`: Next.js sample
- `examples/other-sites/`: how sites by others were tried

## Rules

- Never interfere with an official WebSpatial Runtime.
- Pages without WebXR must not load the 3D code.
- Say what was tested on a headset and what only in the emulator.
