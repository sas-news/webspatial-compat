'use client'

import {
  createElement,
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  version as reactVersion,
} from 'react'
import type { ElementType, ForwardedRef, Ref } from 'react'
import { SPATIAL_EVENT_NAMES, getRegistry } from '../spatial/registry'
import type {
  SpatialElementMeta,
  SpatialEventHandlers,
  SpatialEventOptions,
} from '../spatial/registry'

export const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

/** What `useAnimation` returns for the `xr-animation` prop. */
export interface ElementAnimation {
  attach?(element: HTMLElement): void
  detach?(element: HTMLElement): void
}

/** Props the official fallback removes before they would reach the DOM. */
const SPATIAL_ONLY_PROPS = new Set<string>([
  ...SPATIAL_EVENT_NAMES,
  'spatialEventOptions',
  'onSpatialContentReady',
  'xr-animation',
])

export function splitSpatialProps(props: Record<string, unknown>) {
  const events: SpatialEventHandlers = {}
  const rest: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(props)) {
    if (!SPATIAL_ONLY_PROPS.has(key)) rest[key] = value
    else if (typeof value === 'function' && key.startsWith('onSpatial') && key !== 'onSpatialContentReady') {
      events[key as keyof SpatialEventHandlers] = value as (event: any) => void
    }
  }
  return {
    events,
    rest,
    options: props.spatialEventOptions as SpatialEventOptions | undefined,
    animation: props['xr-animation'] as ElementAnimation | undefined,
  }
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): (() => void) | void {
  if (typeof ref === 'function') return ref(value) as (() => void) | void
  if (ref) (ref as { current: T | null }).current = value
}

/** Announces an element to the runtime without changing the element itself. */
export function useSpatialRegistration(
  ref: ForwardedRef<any>,
  meta: SpatialElementMeta,
  animation?: ElementAnimation,
) {
  const node = useRef<Element | null>(null)
  const latest = useRef(meta)
  const setNode = useCallback(
    (value: Element | null) => {
      const previous = node.current
      if (previous && previous !== value) {
        const registry = getRegistry(window)
        registry.elements.delete(previous)
        registry.version += 1
      }
      node.current = value
      if (value?.nodeType === 1) {
        const registry = getRegistry(window)
        registry.elements.set(value, latest.current)
        registry.version += 1
      }
      const cleanup = assignRef(ref, value)
      if (typeof cleanup !== 'function') return
      // React 19: a returned cleanup replaces the call with null.
      return () => {
        cleanup()
        if (node.current) {
          getRegistry(window).elements.delete(node.current)
          getRegistry(window).version += 1
          node.current = null
        }
      }
    },
    [ref],
  )
  useIsomorphicLayoutEffect(() => {
    // Handlers change on every render; the element usually does not.
    latest.current = meta
    if (node.current?.nodeType === 1) {
      getRegistry(window).elements.set(node.current, meta)
    }
  })
  useIsomorphicLayoutEffect(() => {
    const element = node.current as HTMLElement | null
    if (element?.nodeType !== 1 || !animation?.attach) return
    animation.attach(element)
    return () => animation.detach?.(element)
  }, [animation, setNode])
  return setNode
}

const subscribe = (listener: () => void) => {
  const { listeners } = getRegistry(window)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** True only while this page is being shown in a compatibility session. */
export function useSpatialSession(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => getRegistry(window).session !== null,
    () => false,
  )
}

const wrappers = new Map<ElementType, ElementType>()
const refIsPlainProp = Number.parseInt(reactVersion, 10) >= 19

/**
 * Stand-in for the official `enable-xr` wrapper on devices without a WebSpatial
 * runtime. It renders exactly what the official fallback renders, and remembers
 * the element and its spatial handlers.
 */
export function withSpatialRegistration(type: ElementType): ElementType {
  const cached = wrappers.get(type)
  if (cached) return cached
  // Before React 19 a plain function component rejects refs; without one it is
  // still found through its CSS.
  const acceptsRef = refIsPlainProp || typeof type !== 'function' ||
    Boolean((type as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent)
  const Wrapper = forwardRef<unknown, Record<string, unknown>>(
    function SpatialCompatElement(props, ref) {
      const { events, options, rest, animation } = splitSpatialProps(props)
      const setNode = useSpatialRegistration(ref, { kind: 'element', events, options }, animation)
      delete rest.component
      return createElement(type, acceptsRef ? { ...rest, ref: setNode } : rest)
    },
  )
  const name = typeof type === 'string'
    ? type
    : (type as { displayName?: string; name?: string }).displayName ??
      (type as { name?: string }).name ?? 'Component'
  Wrapper.displayName = `SpatialCompat(${name})`
  wrappers.set(type, Wrapper as unknown as ElementType)
  return Wrapper as unknown as ElementType
}
