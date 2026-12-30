/**
 * The only channel between the React/JSX integration and the XR runtime.
 *
 * It lives on `window` under a global symbol (non-enumerable) because the two
 * sides are separate bundles, and because a scene opened in VR is a same-origin
 * iframe whose own module instances must be readable from the host page.
 * Nothing here imports React or Three, and no official WebSpatial global is used.
 */

export interface Vec3 {
  x: number
  y: number
  z: number
}

export type SpatialEventName =
  | 'onSpatialTap'
  | 'onSpatialDragStart'
  | 'onSpatialDrag'
  | 'onSpatialDragEnd'
  | 'onSpatialRotate'
  | 'onSpatialRotateEnd'
  | 'onSpatialMagnify'
  | 'onSpatialMagnifyEnd'

export const SPATIAL_EVENT_NAMES: readonly SpatialEventName[] = [
  'onSpatialTap',
  'onSpatialDragStart',
  'onSpatialDrag',
  'onSpatialDragEnd',
  'onSpatialRotate',
  'onSpatialRotateEnd',
  'onSpatialMagnify',
  'onSpatialMagnifyEnd',
]

export type SpatialEventHandlers = Partial<
  Record<SpatialEventName, (event: any) => void>
>

export interface SpatialEventOptions {
  constrainedToAxis?: Vec3 | readonly [number, number, number]
}

export interface ModelMeta {
  autoplay?: boolean
  loop?: boolean
  onLoad?: (event: any) => void
  onError?: (event: any) => void
  /** `stagemode="orbit"`: how far it is being turned by hand. */
  orbit?: ModelOrbit
}

/** Degrees; `pitch` goes back to 0 when the model is let go. */
export interface ModelOrbit {
  yaw: number
  pitch: number
  held: boolean
}

/** CSS px, the "points" of WebSpatial, in a metre of 3D content. */
export const POINTS_PER_METER = 1360

/** One 3D entity declared by React; the runtime mirrors it into Three. */
export interface EntityNode {
  type: 'entity' | 'box' | 'plane' | 'sphere' | 'cone' | 'cylinder' | 'model' | 'attachment'
  props: Record<string, any>
  parent: EntityNode | null
  children: Set<EntityNode>
  events: SpatialEventHandlers
  options?: SpatialEventOptions
  ref: unknown
  /** Where an animation has put it, instead of its props. */
  pose?: EntityPose | null
  /** Owned by the runtime while a session is active (a Three Object3D). */
  object?: any
}

export interface EntityPose {
  position: Vec3
  /** Degrees, around x first. */
  rotation: Vec3
  scale: Vec3
}

export interface RealityStore {
  roots: Set<EntityNode>
  materials: Map<string, Record<string, any>>
  textures: Map<string, Record<string, any>>
  models: Map<string, Record<string, any>>
  /** Elements that hold the content of `<AttachmentAsset>`, by its id. */
  attachments: Map<string, Set<HTMLElement>>
  onAttachments: Set<() => void>
  version: number
}

export interface SpatialElementMeta {
  kind: 'element' | 'model' | 'reality' | 'attachment'
  events: SpatialEventHandlers
  options?: SpatialEventOptions
  model?: ModelMeta
  reality?: RealityStore
  /** The entity whose object carries the plane of an attachment. */
  entity?: EntityNode
}

export interface SceneConfig {
  type?: 'window' | 'volume'
  defaultSize?: {
    width?: number | string
    height?: number | string
    depth?: number | string
  }
  [key: string]: unknown
}

export type CoordinateTarget = Window | Element | { node: EntityNode }

/** Implemented by the runtime while a spatial session is active. */
export interface SessionBridge {
  readonly pointsPerMeter: number
  convertCoordinate(position: Vec3, from: unknown, to: unknown): Vec3 | null
}

export interface SpatialRegistry {
  elements: WeakMap<Element, SpatialElementMeta>
  sceneConfigs: Map<string, SceneConfig>
  session: SessionBridge | null
  listeners: Set<() => void>
  /** Steps of running animations, called for every frame of a session. */
  motions: Set<() => void>
  /** Opacity of animated elements. It is applied to their planes, not painted. */
  fades: WeakMap<Element, number>
  /** `<Model>` elements whose file is shown, so that their poster is not. */
  loaded: WeakSet<Element>
  /** Sizes from the web app manifest. */
  sceneDefaults: { window?: SceneConfig; volume?: SceneConfig }
  /** The page was told that it is not spatial, so it may be showing a flat version. */
  toldFlat: boolean
  /** Bumped whenever element metadata changes, so the runtime re-reads it. */
  version: number
}

const KEY = Symbol.for('webspatial-compat/registry')

export function getRegistry(target: object): SpatialRegistry {
  const holder = target as Record<symbol, SpatialRegistry | undefined>
  const existing = holder[KEY]
  if (existing) return existing
  const created: SpatialRegistry = {
    elements: new WeakMap(),
    sceneConfigs: new Map(),
    session: null,
    listeners: new Set(),
    motions: new Set(),
    fades: new WeakMap(),
    loaded: new WeakSet(),
    sceneDefaults: {},
    toldFlat: false,
    version: 0,
  }
  Object.defineProperty(target, KEY, { value: created, configurable: true })
  return created
}

export function setSessionBridge(target: object, bridge: SessionBridge | null) {
  const registry = getRegistry(target)
  if (registry.session === bridge) return
  registry.session = bridge
  for (const listener of [...registry.listeners]) listener()
}

/** Marks an iframe that the runtime created to host an extra spatial scene. */
export const SCENE_FRAME_ATTRIBUTE = 'data-spatial-compat-scene'

/** True inside a scene iframe; such a page must not start its own session. */
export function isEmbeddedScene(win: unknown): boolean {
  try {
    const frame = (win as Window | undefined)?.frameElement
    return frame?.hasAttribute?.(SCENE_FRAME_ATTRIBUTE) === true
  } catch {
    return false // A cross-origin embedder is never ours.
  }
}

/** Answers a page that asks whether it is being shown in space, and remembers a no. */
export function askedAsSpatialPage(win: Window): boolean {
  const registry = getRegistry(win)
  if (registry.session !== null || isEmbeddedScene(win)) return true
  registry.toldFlat = true
  return false
}
