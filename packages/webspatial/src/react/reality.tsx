'use client'

import {
  createContext,
  createElement,
  forwardRef,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import type { ComponentType, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import * as official from '@webspatial/react-sdk'
import { POINTS_PER_METER, getRegistry } from '../spatial/registry'
import type { EntityNode, ModelOrbit, RealityStore, SpatialEventHandlers, Vec3 } from '../spatial/registry'
import { officialRuntimeInCharge } from './detect'
import { markPrimitive } from './jsx-shared'
import {
  splitSpatialProps,
  useIsomorphicLayoutEffect,
  useSpatialRegistration,
  useSpatialSession,
} from './spatialized'

const StoreContext = createContext<RealityStore | null>(null)
const ParentContext = createContext<EntityNode | null>(null)

function createStore(): RealityStore {
  return {
    roots: new Set(), materials: new Map(), textures: new Map(), models: new Map(), version: 0,
    attachments: new Map(), onAttachments: new Set(),
  }
}

/** Chooses once per mounted component between the official one and ours. */
function choose<P>(name: string, original: unknown, Fallback: ComponentType<any>) {
  const Chosen = forwardRef<unknown, P>(function SpatialCompatPrimitive(props, ref) {
    const [Component] = useState(() =>
      officialRuntimeInCharge() ? (original as ComponentType<any>) : Fallback)
    return createElement(Component, ref === null ? { ...props } : { ...props, ref })
  })
  Chosen.displayName = name
  return Chosen as unknown as ComponentType<any>
}

const RealityFallback = forwardRef<any, Record<string, any>>(
  function RealityFallback(props, ref) {
    const { events, options, rest, animation } = splitSpatialProps(props)
    const [store] = useState(createStore)
    const active = useSpatialSession()
    const nested = useContext(InsideAttachment)
    const { children, 'enable-xr': _marker, ...div } = rest
    const setNode = useSpatialRegistration(ref, {
      kind: 'reality', events, options, reality: store,
    }, animation)
    if (nested) {
      console.warn('[spatial-compat] <Reality> cannot be used inside <AttachmentAsset>.')
      return null
    }
    // Outside a session this is the official fallback: an empty placeholder
    // whose children are not mounted.
    return (
      <div {...div} ref={setNode} aria-hidden>
        {active && (
          <StoreContext.Provider value={store}>{children as ReactNode}</StoreContext.Provider>
        )}
      </div>
    )
  },
)

const DEGREES_PER_PX = 0.5
const MAX_PITCH = 100

/** Turns a model by dragging it. */
function orbitEvents(orbit: ModelOrbit): SpatialEventHandlers {
  let yaw = 0
  return {
    onSpatialDragStart() {
      ;({ yaw } = orbit)
      orbit.held = true
    },
    onSpatialDrag({ translationX, translationY }: { translationX: number; translationY: number }) {
      orbit.yaw = yaw + translationX * DEGREES_PER_PX
      orbit.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, -translationY * DEGREES_PER_PX))
    },
    onSpatialDragEnd() {
      orbit.held = false
    },
  }
}

const ModelFallback = forwardRef<any, Record<string, any>>(
  function ModelFallback(props, ref) {
    const { events, options, rest, animation } = splitSpatialProps(props)
    const active = useSpatialSession()
    const orbit = useRef<ModelOrbit>({ yaw: 0, pitch: 0, held: false }).current
    const orbits = rest.stagemode === 'orbit'
    const { 'enable-xr': marker, onLoad, onError, ...model } = rest as Record<string, any>
    const setNode = useSpatialRegistration(ref, {
      // As in the official Runtime, turning it leaves no gestures for the page.
      kind: 'model', events: orbits ? orbitEvents(orbit) : events, options,
      model: {
        autoplay: Boolean(model.autoplay ?? model.autoPlay),
        loop: Boolean(model.loop), onLoad, onError,
        ...(orbits ? { orbit } : {}),
      },
    }, animation)
    void marker
    // Browsers without <model> treat it as an inline element without a box; give
    // it the standard one, but only while it is being shown in space.
    const style = active ? { display: 'inline-block', ...model.style } : model.style
    return createElement('model', { ...model, style, ref: setNode })
  },
)

export const Reality = markPrimitive(choose('Reality', official.Reality, RealityFallback))
export const Model = markPrimitive(choose('Model', official.Model, ModelFallback))

export const SceneGraph = choose('SceneGraph', official.SceneGraph,
  ({ children }: { children?: ReactNode }) => (
    <ParentContext.Provider value={null}>{children}</ParentContext.Provider>
  ))
export { SceneGraph as World }

/** Keeps an entity in the tree that the runtime draws. */
function useEntityNode(
  store: RealityStore | null, parent: EntityNode | null, node: EntityNode, update: () => void,
) {
  useIsomorphicLayoutEffect(() => {
    update()
    if (store) store.version += 1
  })
  useIsomorphicLayoutEffect(() => {
    if (!store) return
    const siblings = parent?.children ?? store.roots
    node.parent = parent
    siblings.add(node)
    store.version += 1
    return () => {
      siblings.delete(node)
      store.version += 1
    }
  }, [store, parent, node])
}

/** What `useEntityAnimation` returns for the `animation` prop. */
interface EntityAnimation {
  attach?(node: EntityNode): void
  detach?(node: EntityNode): void
  propsChanged?(): void
}

function entity(name: string, type: EntityNode['type'], original: unknown) {
  const Fallback = forwardRef<unknown, Record<string, any>>(
    function EntityFallback({ children, animation, ...props }, ref) {
      const store = useContext(StoreContext)
      const parent = useContext(ParentContext)
      const { events, options, rest } = splitSpatialProps(props)
      const [node] = useState<EntityNode>(() => {
        const created: EntityNode = {
          type, props: rest, parent: null, children: new Set(), events, options, ref: null,
        }
        created.ref = createEntityRef(created)
        return created
      })
      useImperativeHandle(ref, () => node.ref, [node])
      useEntityNode(store, parent, node, () => {
        node.props = rest
        node.events = events
        node.options = options
        ;(animation as EntityAnimation | undefined)?.propsChanged?.()
      })
      useIsomorphicLayoutEffect(() => {
        const motion = animation as EntityAnimation | undefined
        if (!store || !motion?.attach) return
        motion.attach(node)
        return () => motion.detach?.(node)
      }, [store, node, animation])
      return store
        ? <ParentContext.Provider value={node}>{children}</ParentContext.Provider>
        : null
    },
  )
  return choose(name, original, Fallback as unknown as ComponentType<any>)
}

/** The public shape of an official EntityRef, resolved against this runtime. */
function createEntityRef(node: EntityNode) {
  const root = () => {
    let top = node
    while (top.parent) top = top.parent
    return top
  }
  const find = (id: string, from: EntityNode = root()): EntityNode | null => {
    if (from.props.id === id) return from
    for (const child of from.children) {
      const found = find(id, child)
      if (found) return found
    }
    return null
  }
  const convert = async (position: Vec3, from: unknown, to: unknown) =>
    getRegistry(window).session?.convertCoordinate(position, from, to) ?? position
  return {
    node,
    get id() { return node.props.id as string | undefined },
    get name() { return node.props.name as string | undefined },
    entity: null,
    convertFromEntityToEntity: (from: string, to: string, position: Vec3) =>
      convert(position, { node: find(from) }, { node: find(to) }),
    convertFromEntityToReality: (id: string, position: Vec3) =>
      convert(position, { node: find(id) }, window),
    convertFromRealityToEntity: (id: string, position: Vec3) =>
      convert(position, window, { node: find(id) }),
  }
}

export const Entity = entity('Entity', 'entity', official.Entity)
export const BoxEntity = entity('BoxEntity', 'box', official.BoxEntity)
export const PlaneEntity = entity('PlaneEntity', 'plane', official.PlaneEntity)
export const SphereEntity = entity('SphereEntity', 'sphere', official.SphereEntity)
export const ConeEntity = entity('ConeEntity', 'cone', official.ConeEntity)
export const CylinderEntity = entity('CylinderEntity', 'cylinder', official.CylinderEntity)
export const ModelEntity = entity('ModelEntity', 'model', official.ModelEntity)
export {
  BoxEntity as Box, PlaneEntity as Plane, SphereEntity as Sphere,
  ConeEntity as Cone, CylinderEntity as Cylinder,
}

function resource(
  name: string, original: unknown, pick: (store: RealityStore) => Map<string, Record<string, any>>,
) {
  return choose(name, original, function ResourceFallback(props: Record<string, any>) {
    const store = useContext(StoreContext)
    const latest = useRef(props)
    useIsomorphicLayoutEffect(() => {
      latest.current = props
      if (!store) return
      pick(store).set(props.id, props)
      store.version += 1
    })
    useEffect(() => {
      if (!store) return
      const { id } = props
      return () => {
        pick(store).delete(id)
        store.version += 1
      }
    }, [store, props.id])
    return null
  })
}

export const UnlitMaterial = resource('UnlitMaterial', official.UnlitMaterial, s => s.materials)
export const Material = resource('Material', official.Material, s => s.materials)
export const Texture = resource('Texture', official.Texture, s => s.textures)
export const ModelAsset = resource('ModelAsset', official.ModelAsset, s => s.models)

/** Set in the content of an attachment, which is flat. */
const InsideAttachment = createContext(false)

/** Elements of attachments; page scripts and styles may recognise them by it. */
const HOST = 'data-spatial-compat-attachment'
const DEFAULT_ATTACHMENT_SIZE = 100
const GLASS = new Set(['translucent', 'thin', 'regular', 'thick'])

/**
 * Attachments that do not overlap on the page can be painted as one image. One
 * that finds no room lies on top of others, which costs an image of its own.
 */
function findRoom(host: HTMLElement, w: number, h: number): [number, number] {
  const { clientWidth, clientHeight } = document.documentElement
  const others = Array.from(document.querySelectorAll<HTMLElement>(`[${HOST}]`))
    .filter(other => other !== host)
    .map(({ offsetLeft: x, offsetTop: y, offsetWidth, offsetHeight }) =>
      ({ x, y, right: x + offsetWidth, bottom: y + offsetHeight }))
  for (const y of [0, ...others.map(o => o.bottom + 1)]) {
    for (const x of [0, ...others.map(o => o.right + 1)]) {
      if (x + w > clientWidth || y + h > clientHeight) continue
      if (!others.some(o => x < o.right && o.x < x + w && y < o.bottom && o.y < y + h)) return [x, y]
    }
  }
  return [0, 0]
}

function createHost(): HTMLElement {
  const host = document.createElement('div')
  host.setAttribute(HOST, '')
  // Laid out in the page for its styles and for hit testing, but only seen in space.
  // Containment makes it the frame of fixed content too.
  host.style.cssText =
    'position:fixed;margin:0;box-sizing:border-box;overflow:auto;scrollbar-width:none;' +
    'contain:layout paint;opacity:0;z-index:-2147483648'
  return host
}

function AttachmentEntityFallback(props: Record<string, any>) {
  const store = useContext(StoreContext)
  const parent = useContext(ParentContext)
  const [node] = useState<EntityNode>(() => ({
    type: 'attachment', props, parent: null, children: new Set(), events: {}, ref: null,
  }))
  const hostRef = useRef<HTMLElement | null>(null)
  const { attachment, width, height, size, cornerRadius, backgroundMaterial } = props
  useEntityNode(store, parent, node, () => {
    node.props = props
  })

  useIsomorphicLayoutEffect(() => {
    if (!store) return
    const host = createHost()
    hostRef.current = host
    document.body.append(host)
    const registry = getRegistry(window)
    registry.elements.set(host, { kind: 'attachment', events: {}, entity: node })
    registry.version += 1
    return () => {
      hostRef.current = null
      registry.elements.delete(host)
      registry.version += 1
      host.remove()
    }
  }, [store, node])

  // 2.x gives metres, 1.x points.
  const points = (metres: unknown, legacy: unknown) =>
    Math.max(1, typeof metres === 'number' && Number.isFinite(metres)
      ? metres * POINTS_PER_METER
      : Number(legacy) || DEFAULT_ATTACHMENT_SIZE)
  const w = points(width, size?.width)
  const h = points(height, size?.height)
  const radius = Number.isFinite(cornerRadius) && cornerRadius > 0 ? cornerRadius : 0
  const material = GLASS.has(backgroundMaterial) ? backgroundMaterial : 'transparent'
  useIsomorphicLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const [x, y] = findRoom(host, w, h)
    host.style.left = `${x}px`
    host.style.top = `${y}px`
    host.style.width = `${w}px`
    host.style.height = `${h}px`
  }, [store, node, w, h])
  useIsomorphicLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    host.style.borderRadius = `${radius}px`
    host.style.setProperty('--xr-background-material', material)
  }, [store, node, radius, material])

  useIsomorphicLayoutEffect(() => {
    const host = hostRef.current
    if (!store || !host) return
    const { attachments, onAttachments } = store
    const hosts = attachments.get(attachment) ?? new Set()
    attachments.set(attachment, hosts.add(host))
    onAttachments.forEach(listener => listener())
    return () => {
      hosts.delete(host)
      onAttachments.forEach(listener => listener())
    }
  }, [store, node, attachment])
  return null
}

let hostCount = 0
const hostKeys = new WeakMap<HTMLElement, string>()
function keyOf(host: HTMLElement) {
  let key = hostKeys.get(host)
  if (!key) hostKeys.set(host, (key = `attachment-${hostCount += 1}`))
  return key
}

/** Its content is mounted once for every entity that shows it. */
function AttachmentAssetFallback(
  { id, name, children }: { id?: string; name?: string; children?: ReactNode },
) {
  const store = useContext(StoreContext)
  const [hosts, setHosts] = useState<HTMLElement[]>([])
  const asset = id ?? name // `name` in 1.x
  useIsomorphicLayoutEffect(() => {
    if (!store || asset === undefined) return
    const read = () => {
      const next = [...store.attachments.get(asset) ?? []]
      setHosts(now =>
        (now.length === next.length && now.every((host, i) => host === next[i]) ? now : next))
    }
    read()
    store.onAttachments.add(read)
    return () => {
      store.onAttachments.delete(read)
    }
  }, [store, asset])
  return (
    <InsideAttachment.Provider value>
      {hosts.map(host => createPortal(children, host, keyOf(host)))}
    </InsideAttachment.Provider>
  )
}

export const AttachmentAsset = choose('AttachmentAsset', official.AttachmentAsset, AttachmentAssetFallback)
export const AttachmentEntity = choose('AttachmentEntity', official.AttachmentEntity, AttachmentEntityFallback)
