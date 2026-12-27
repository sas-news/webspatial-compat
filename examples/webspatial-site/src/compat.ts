import { SpatialCompat } from '@spatial-compat/webspatial'
import { recordEvent, recordReport, showReport, showSavedReport } from './report'

// Lets a tester compare settings on a headset, e.g. `?resolution=1.5&ratio=2`.
const query = new URLSearchParams(location.search)
const number = (name: string) => {
  const value = Number(query.get(name))
  return value > 0 ? value : undefined
}

// The only application-side call the compatibility layer needs; `spatial` is optional.
const compat = SpatialCompat.initialize({
  fallback: 'webxr',
  showEnterButton: true,
  // `?room=off`: a plain VR session, to compare its speed.
  ...(query.get('room') === 'off' ? { modes: ['vr'] as const } : {}),
  spatial: {
    resolutionScale: number('resolution'),
    pixelRatio: number('ratio'),
    windowScale: number('size'),
    distance: number('distance'),
    keyboard: (['built-in', 'system'] as const).find(name => name === query.get('keyboard')),
    onEvent: recordEvent,
  },
})

// Exposed for the automated checks in scripts/.
declare global {
  interface Window {
    compat?: Awaited<typeof compat>
  }
}
void compat.then(controller => {
  window.compat = controller
  if (controller.capability?.eligible) showSavedReport()
  controller.subscribe(({ status, reason }) => {
    if (reason === 'session-started') recordReport(() => controller.getDiagnostics())
    if (reason === 'session-ended' || status === 'error') showReport(controller.getDiagnostics())
  })
})
