import type { ElementType } from 'react'
import { officialRuntimeInCharge } from './detect'
import { takeMarkers } from './markers'
import { withSpatialRegistration } from './spatialized'

const PRIMITIVE = Symbol.for('@spatial-compat/webspatial/primitive')

/** Components that handle `enable-xr` themselves (Model, Reality). */
export function markPrimitive<T extends object>(component: T): T {
  return Object.assign(component, { [PRIMITIVE]: true })
}

function isPrimitive(type: unknown): boolean {
  return (
    (typeof type === 'object' || typeof type === 'function') &&
    type !== null && (type as Record<symbol, unknown>)[PRIMITIVE] === true
  )
}

/** Replaces an element that is marked as spatial by one that registers itself. */
export function prepare(
  type: ElementType, props: Record<string, any> | null,
): { type: ElementType; props: Record<string, any> | null } {
  if (typeof type === 'symbol') return { type, props }
  const unmarked = takeMarkers(props)
  if (!unmarked || officialRuntimeInCharge()) return { type, props }
  // With the marker the official JSX runtime would wrap it and drop its handlers.
  if (isPrimitive(type)) return { type, props: unmarked }
  return { type: withSpatialRegistration(type), props: unmarked }
}
