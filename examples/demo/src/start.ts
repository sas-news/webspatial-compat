import { SpatialCompat } from 'webspatial-compat'

declare global {
  interface Window {
    /** For the automated checks in scripts/. */
    compat?: Awaited<ReturnType<typeof SpatialCompat.initialize>>
  }
}

/** Puts the button into `root` where the browser can do WebXR. */
export async function start(root?: HTMLElement) {
  const controller = window.compat = await SpatialCompat.initialize({
    fallback: 'webxr', showEnterButton: true, buttonLabel: 'Enter VR', root,
  })
  const { dataset } = document.documentElement
  // A page opened during a session is a window of it from the start.
  const embedded = controller.getState().reason === 'embedded-scene'
  if (embedded) dataset.spatial = ''
  if (embedded || controller.capability?.eligible) dataset.xr = 'ready'
  if (embedded) return
  let entered = false
  controller.subscribe(({ status }) => {
    // For reports from a headset: `?debug` shows what happened in the last session.
    if (status === 'active') entered = true
    else if (entered && new URLSearchParams(location.search).has('debug')) {
      const report = document.querySelector('#debug') ?? document.body.appendChild(document.createElement('pre'))
      report.id = 'debug'
      report.textContent = `${navigator.userAgent}\n${JSON.stringify(controller.getDiagnostics(), null, 1)}`
    }
    // Pictures stand in for the 3D models on a flat screen only.
    const spatial = status === 'active' || controller.detection.decision === 'official-runtime'
    if (spatial) dataset.spatial = ''
    else delete dataset.spatial
  })
}
