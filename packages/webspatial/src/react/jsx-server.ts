import type { ElementType } from 'react'
import { SpatialElement } from './client'
import { takeMarkers } from './markers'

const CLIENT_REFERENCE = Symbol.for('react.client.reference')
let warned = false

/**
 * On the server nothing can be registered, so the element is handed to a Client
 * Component that does it in the browser.
 */
export function prepareOnServer(type: ElementType, props: Record<string, any> | null) {
  const unmarked = typeof type === 'symbol' ? null : takeMarkers(props)
  if (!unmarked) return { type, props }
  const passable = typeof type === 'string' ||
    (type as unknown as { $$typeof?: symbol }).$$typeof === CLIENT_REFERENCE
  if (passable) return { type: SpatialElement as ElementType, props: { ...unmarked, spatialCompatAs: type } }
  if (!warned) {
    warned = true
    console.warn('[spatial-compat] enable-xr on a Server Component has no effect; put it on an element inside of it')
  }
  return { type, props: unmarked }
}
