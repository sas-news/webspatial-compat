import { SpatialCompat } from '@spatial-compat/webspatial'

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
  controller.subscribe(({ status }) => {
    // Pictures stand in for the 3D models on a flat screen only.
    const spatial = status === 'active' || controller.detection.decision === 'official-runtime'
    if (spatial) dataset.spatial = ''
    else delete dataset.spatial
  })
}
