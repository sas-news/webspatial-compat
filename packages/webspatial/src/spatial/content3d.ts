import {
  AnimationMixer,
  Box3,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LoopOnce,
  LoopRepeat,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Raycaster,
  SRGBColorSpace,
  Shape,
  SphereGeometry,
  TextureLoader,
  Vector3,
} from 'three'
import type { AnimationAction, BufferGeometry, Material, Object3D, Plane, Ray, Texture } from 'three'
import type { DomScene, LayerView } from './dom-scene'
import type { EntityNode, RealityStore } from './registry'

export interface EntityHit {
  node: EntityNode
  scene: DomScene
  view: LayerView
  point: Vector3
  distance: number
}

interface LoadedModel {
  object: Object3D
  animations: any[]
}

type Issue = (code: string, message: string) => void

const absolute = (url: string, view: LayerView) =>
  new URL(url, view.layer.element!.ownerDocument.baseURI).href

/**
 * A USD file that names no unit is in centimetres, by the format's definition and
 * in RealityKit. Three takes it for metres, and does not tell that none was named.
 */
export async function loadUsd(url: string): Promise<Object3D> {
  const [{ USDLoader }, { USDComposer }, response] = await Promise.all([
    import('three/addons/loaders/USDLoader.js'),
    // @ts-expect-error Has no type declarations.
    import('three/addons/loaders/usd/USDComposer.js') as Promise<{ USDComposer: any }>,
    fetch(url),
  ])
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const buffer = await response.arrayBuffer()
  return new Promise((resolve, reject) => {
    const { prototype } = USDComposer
    const { compose } = prototype
    // Only for the duration of this call, in which the file is read.
    let depth = 0 // Files referred to are composed within.
    prototype.compose = function (this: unknown, data: any, ...rest: unknown[]) {
      depth += 1
      const group = compose.call(this, data, ...rest)
      depth -= 1
      if (depth === 0 && data?.specsByPath?.['/']?.fields?.metersPerUnit === undefined) group.scale.setScalar(0.01)
      return group
    }
    try {
      const loader = new USDLoader() as unknown as {
        parse(data: ArrayBuffer, path: string, done: (group: Object3D) => void, fail: (e: unknown) => void): void
      }
      loader.parse(buffer, new URL('.', url).href, resolve, reject)
    } catch (error) {
      reject(error)
    } finally {
      prototype.compose = compose
    }
  })
}

/** Loaders are only fetched when a page really uses 3D models. */
async function loadModel(url: string, type: string | null): Promise<LoadedModel> {
  const usd = /usd/i.test(type ?? '') || /\.usd[acz]?($|[?#])/i.test(url)
  if (usd) {
    const object = await loadUsd(url)
    return { object, animations: object.animations ?? [] }
  }
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const gltf = await new GLTFLoader().loadAsync(url)
  return { object: gltf.scene, animations: gltf.animations }
}

/** One at a time: reading a file keeps the page, and with it the headset, busy. */
let reading: Promise<unknown> = Promise.resolve()
function readModel(url: string, type: string | null, wanted: () => boolean): Promise<LoadedModel | null> {
  const model = reading.then(() => (wanted() ? loadModel(url, type) : null))
  reading = model.catch(() => {})
  return model
}

function materialsOf(object: Object3D): Material[] {
  const found = new Set<Material>()
  object.traverse(child => {
    for (const material of [(child as Mesh).material ?? []].flat()) found.add(material)
  })
  return [...found]
}

function texturesOf(object: Object3D): Texture[] {
  const found = new Set<Texture>()
  for (const material of materialsOf(object)) {
    for (const value of Object.values(material)) if ((value as Texture | null)?.isTexture) found.add(value as Texture)
  }
  return [...found]
}

/** Pictures larger than can be seen only cost memory and time. */
async function shrinkTextures(object: Object3D, limit: number) {
  const smaller = new Map<unknown, ImageBitmap>()
  for (const texture of texturesOf(object)) {
    const image = texture.image as ImageBitmap | null
    const longest = Math.max(image?.width ?? 0, image?.height ?? 0)
    if (typeof ImageBitmap === 'undefined' || !(image instanceof ImageBitmap) || longest <= limit) continue
    let bitmap = smaller.get(image)
    if (!bitmap) {
      bitmap = await createImageBitmap(image, {
        resizeWidth: Math.max(1, Math.round((image.width * limit) / longest)),
        resizeHeight: Math.max(1, Math.round((image.height * limit) / longest)),
        resizeQuality: 'medium', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
      })
      smaller.set(image, bitmap)
    }
    texture.image = bitmap
    texture.needsUpdate = true
  }
  for (const image of smaller.keys()) (image as ImageBitmap).close()
}

/** Whether it stays black where there is no light. */
function needsLight(object: Object3D): boolean {
  let lit = false
  object.traverse(child => {
    for (const material of [(child as Mesh).material ?? []].flat()) {
      lit ||= !(material as MeshBasicMaterial).isMeshBasicMaterial
    }
  })
  return lit
}

function disposeObject(object: Object3D) {
  object.traverse(child => {
    const mesh = child as Mesh
    mesh.geometry?.dispose()
  })
  for (const texture of texturesOf(object)) texture.dispose()
  for (const material of materialsOf(object)) material.dispose()
}

interface Content {
  update(view: LayerView): void
  tick(delta: number): void
  dispose(): void
  hit?(raycaster: Raycaster, within: (point: Vector3) => boolean): { node: EntityNode; point: Vector3; distance: number } | null
}

/** `<Model>`: one file fitted into the box in front of its element. */
class ModelContent implements Content {
  private url = ''
  /** Fits the model into its box. */
  private scale = 1
  private object: Object3D | null = null
  private readonly bounds = new Vector3(1, 1, 1)
  private mixer: AnimationMixer | null = null
  private action: AnimationAction | null = null
  /** Set by the page through `entityTransform`: CSS px, y down. */
  private transform: DOMMatrixReadOnly | null = null
  private rate = 1
  private playing = false
  private withdraw: (() => void) | null = null
  private settle: ((loaded: boolean) => void) | null = null

  constructor(
    private readonly points: number,
    private readonly onIssue: Issue,
    private readonly onLit: () => void,
    private readonly edges: Plane[],
    /** Resolves once the textures are on the GPU. */
    private readonly prepare: (textures: Texture[]) => Promise<void>,
  ) {}

  private source(element: Element) {
    const direct = element.getAttribute('src')
    const list = [
      ...(direct ? [{ src: direct, type: null as string | null }] : []),
      ...Array.from(element.querySelectorAll('source'), source => ({
        src: source.getAttribute('src') ?? '',
        type: source.getAttribute('type'),
      })),
    ].filter(entry => entry.src)
    return (
      list.find(entry => /gl(b|tf)/i.test(entry.type ?? entry.src)) ?? list[0]
    )
  }

  update(view: LayerView) {
    const element = view.layer.element!
    if (!this.withdraw) this.withdraw = this.offer(element)
    const source = this.source(element)
    if (source && source.src !== this.url) {
      this.url = source.src
      this.clear()
      void this.load(source, element, view)
    }
    this.fit(view)
  }

  /** The properties of a `ModelRef`, for as long as the model is shown. */
  private offer(element: Element): () => void {
    const { DOMMatrixReadOnly: Matrix } = element.ownerDocument.defaultView as unknown as typeof globalThis
    const content = this
    const ready = new Promise<boolean>(resolve => { this.settle = resolve })
    const members: PropertyDescriptorMap = {
      entityTransform: {
        get: () => content.transform ?? new Matrix(),
        set(value: DOMMatrixReadOnly) {
          content.transform = Matrix.fromMatrix(value)
          content.pose()
        },
      },
      ready: { get: () => ready },
      currentSrc: { get: () => (content.object ? new URL(content.url, element.ownerDocument.baseURI).href : '') },
      paused: { get: () => !content.playing },
      duration: { get: () => content.action?.getClip().duration ?? 0 },
      currentTime: {
        get: () => content.action?.time ?? 0,
        set(value: number) {
          const { action } = content
          if (action) action.time = Math.min(action.getClip().duration, Math.max(0, Number(value) || 0))
          content.mixer?.update(0)
        },
      },
      playbackRate: {
        get: () => content.rate,
        set(value: number) {
          content.rate = Number(value) || 0
          content.action?.setEffectiveTimeScale(content.rate)
        },
      },
      play: { value: async () => content.setPlaying(true) },
      pause: { value: async () => content.setPlaying(false) },
    }
    for (const [name, member] of Object.entries(members)) {
      Object.defineProperty(element, name, { ...member, configurable: true })
    }
    return () => {
      for (const name of Object.keys(members)) delete (element as unknown as Record<string, unknown>)[name]
    }
  }

  private setPlaying(playing: boolean) {
    this.playing = playing
    const { action } = this
    if (!action) return
    if (playing) {
      // One that has run to its end starts over.
      if (action.paused && action.time >= action.getClip().duration) action.reset()
      action.paused = false
      action.play()
    } else action.paused = true
  }

  private async load(
    source: { src: string; type: string | null }, element: Element, view: LayerView,
  ) {
    const { src } = source
    const meta = view.layer.meta?.model
    const event = (type: string) =>
      new (element.ownerDocument.defaultView as unknown as typeof globalThis).CustomEvent(type)
    try {
      const model = await readModel(absolute(src, view), source.type, () => this.url === src)
      if (!model) return
      const { object, animations } = model
      const { w, h } = view.layer.rect
      await shrinkTextures(object, Math.max(w, h) > 512 ? 1024 : 512)
      for (const material of materialsOf(object)) material.clippingPlanes = this.edges
      if (this.url === src) await this.prepare(texturesOf(object))
      if (this.url !== src || !view.content) return disposeObject(object)
      if (needsLight(object)) this.onLit()
      const box = new Box3().setFromObject(object)
      box.getSize(this.bounds)
      object.position.sub(box.getCenter(new Vector3()))
      this.object = new Group().add(object)
      view.content.add(this.object)
      if (animations.length) {
        this.mixer = new AnimationMixer(object)
        const action = this.action = this.mixer.clipAction(animations[0])
        action.setLoop(meta?.loop ? LoopRepeat : LoopOnce, Infinity)
        action.clampWhenFinished = true
        action.setEffectiveTimeScale(this.rate)
        this.mixer.addEventListener('finished', () => { this.playing = false })
        if (meta?.autoplay || this.playing) this.setPlaying(true)
      }
      this.fit(view)
      this.settle?.(true)
      meta?.onLoad?.(event('modelloaded'))
    } catch (error) {
      if (this.url !== src) return
      this.onIssue('model-load-failed', `${src}: ${error instanceof Error ? error.message : String(error)}`)
      this.settle?.(false)
      meta?.onError?.(event('modelloadfailed'))
    }
  }

  private fit(view: LayerView) {
    const { w, h } = view.layer.rect
    const depth = view.layer.depth || Math.min(w, h)
    placeContent(view, depth, this.points)
    if (!this.object) return
    const metres = (px: number) => px / this.points
    this.scale = Math.min(
      metres(w) / (this.bounds.x || 1),
      metres(h) / (this.bounds.y || 1),
      metres(depth) / (this.bounds.z || 1),
    )
    this.pose()
  }

  private pose() {
    const { object, transform, points, scale } = this
    if (!object) return
    object.matrixAutoUpdate = false
    object.matrix.identity()
    // From the page's space to that of the content and back.
    if (transform) {
      object.matrix.makeScale(1 / points, -1 / points, 1 / points)
        .multiply(new Matrix4().fromArray(transform.toFloat64Array()))
        .multiply(new Matrix4().makeScale(points, -points, points))
    }
    object.matrix.multiply(new Matrix4().makeScale(scale, scale, scale))
    object.matrixWorldNeedsUpdate = true
  }

  tick(delta: number) {
    this.mixer?.update(delta)
  }

  private clear() {
    this.mixer?.stopAllAction()
    this.mixer = this.action = null
    if (this.object) {
      this.object.removeFromParent()
      disposeObject(this.object)
      this.object = null
    }
  }

  dispose() {
    this.url = ''
    this.clear()
    this.withdraw?.()
    this.withdraw = null
  }
}

/** Origin at the centre of the box in front of the plane, metres, y up. */
function placeContent(view: LayerView, depth: number, points: number) {
  const { w, h } = view.layer.rect
  view.content!.position.set(w / 2, h / 2, depth / 2)
  view.content!.scale.set(points, -points, points)
}

function roundedRect(w: number, h: number, radius: number): Shape {
  const r = Math.min(radius, w / 2, h / 2)
  const shape = new Shape()
  shape.moveTo(-w / 2 + r, -h / 2)
  shape.lineTo(w / 2 - r, -h / 2)
  shape.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false)
  shape.lineTo(w / 2, h / 2 - r)
  shape.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false)
  shape.lineTo(-w / 2 + r, h / 2)
  shape.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false)
  shape.lineTo(-w / 2, -h / 2 + r)
  shape.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false)
  return shape
}

const DEFAULT_SIZE = 0.1
const DEGREE = Math.PI / 180

function geometryFor(node: EntityNode): BufferGeometry | null {
  const p = node.props
  const size = (value: unknown) => {
    const parsed = Number(value)
    return value !== undefined && Number.isFinite(parsed) ? parsed : DEFAULT_SIZE
  }
  const corner = Number(p.cornerRadius) || 0
  switch (node.type) {
    case 'box': {
      const [w, h, d] = [size(p.width), size(p.height), size(p.depth)]
      if (!corner) return new BoxGeometry(w, h, d)
      const r = Math.min(corner, w / 2, h / 2, d / 2) * 0.999
      const geometry = new ExtrudeGeometry(roundedRect(w - 2 * r, h - 2 * r, 0), {
        depth: d - 2 * r, bevelEnabled: true, bevelSize: r, bevelThickness: r, bevelSegments: 4,
      })
      return geometry.translate(0, 0, -(d - 2 * r) / 2)
    }
    case 'plane': {
      const [w, h] = [size(p.width), size(p.height)]
      if (!corner) return new PlaneGeometry(w, h)
      return new ExtrudeGeometry(roundedRect(w, h, corner), { depth: 1e-4, bevelEnabled: false })
    }
    case 'sphere':
      return new SphereGeometry(size(p.radius), 32, 24)
    case 'cone':
      return new ConeGeometry(size(p.radius), size(p.height), 32)
    case 'cylinder':
      return new CylinderGeometry(size(p.radius), size(p.radius), size(p.height), 32)
    default:
      return null
  }
}

interface Mounted {
  object: Group
  body: Object3D | null
  key: string
  ownedGeometry: BufferGeometry | null
}

/** `<Reality>`: mirrors the entity tree that React maintains. */
class RealityContent implements Content {
  private version = -1
  private readonly mounted = new Map<EntityNode, Mounted>()
  private readonly materials = new Map<string, MeshBasicMaterial>()
  private readonly textures = new Map<string, { url: string; texture: Texture }>()
  private readonly models = new Map<string, { url: string; model: LoadedModel | null }>()
  private readonly fallback = new MeshBasicMaterial({ color: 0xffffff })
  private view: LayerView | null = null

  constructor(
    private readonly points: number,
    private readonly onIssue: Issue,
    private readonly onLit: () => void,
    /** CSS px; 0 for a flat window. */
    private readonly sceneDepth: number,
    private readonly edges: Plane[],
    private readonly prepare: (textures: Texture[]) => Promise<void>,
  ) {
    this.fallback.clippingPlanes = edges
  }

  update(view: LayerView) {
    this.view = view
    // The default depth of a container is that of its scene; a flat window scene
    // has none, so use the plane's shorter side.
    const { w, h } = view.layer.rect
    placeContent(view, view.layer.depth || this.sceneDepth || Math.min(w, h), this.points)
  }

  tick() {
    const store = this.view?.layer.meta?.reality
    if (!store || store.version === this.version) return
    this.version = store.version
    this.sync(store)
  }

  private touch() {
    this.version = -1
  }

  private sync(store: RealityStore) {
    this.syncTextures(store)
    this.syncMaterials(store)
    this.syncModels(store)
    const alive = new Set<EntityNode>()
    const visit = (node: EntityNode, parent: Object3D) => {
      alive.add(node)
      const mounted = this.mount(node)
      if (mounted.object.parent !== parent) parent.add(mounted.object)
      for (const child of node.children) visit(child, mounted.object)
    }
    for (const node of store.roots) visit(node, this.view!.content!)
    for (const [node, mounted] of this.mounted) {
      if (alive.has(node)) continue
      this.mounted.delete(node)
      node.object = undefined
      mounted.object.removeFromParent()
      mounted.ownedGeometry?.dispose()
    }
  }

  private syncTextures(store: RealityStore) {
    for (const [id, props] of store.textures) {
      const url = absolute(props.url, this.view!)
      if (this.textures.get(id)?.url === url) continue
      this.textures.get(id)?.texture.dispose()
      const texture = new TextureLoader().load(
        url, () => props.onLoad?.(), undefined, error => props.onError?.(error),
      )
      texture.colorSpace = SRGBColorSpace
      this.textures.set(id, { url, texture })
    }
  }

  private syncMaterials(store: RealityStore) {
    for (const [id, props] of store.materials) {
      let material = this.materials.get(id)
      if (!material) this.materials.set(id, (material = new MeshBasicMaterial({ clippingPlanes: this.edges })))
      material.color.set(props.color ?? '#ffffff')
      const map = props.textureId ? this.textures.get(props.textureId)?.texture ?? null : null
      if (material.map !== map) {
        material.map = map
        material.needsUpdate = true
      }
      material.opacity = props.opacity ?? 1
      material.transparent = props.transparent === true || material.opacity < 1
    }
    for (const [id, material] of this.materials) {
      if (store.materials.has(id)) continue
      material.dispose()
      this.materials.delete(id)
    }
  }

  private syncModels(store: RealityStore) {
    for (const [id, props] of store.models) {
      const url = absolute(props.src, this.view!)
      if (this.models.get(id)?.url === url) continue
      const entry: { url: string; model: LoadedModel | null } = { url, model: null }
      this.models.set(id, entry)
      readModel(url, null, () => this.models.get(id) === entry).then(
        async model => {
          if (!model) return
          for (const material of materialsOf(model.object)) material.clippingPlanes = this.edges
          await this.prepare(texturesOf(model.object))
          if (this.models.get(id) !== entry) return disposeObject(model.object)
          entry.model = model
          if (needsLight(model.object)) this.onLit()
          this.touch()
          props.onLoad?.()
        },
        error => {
          this.onIssue('model-load-failed', `${url}: ${error instanceof Error ? error.message : String(error)}`)
          props.onError?.(error)
        },
      )
    }
  }

  private mount(node: EntityNode): Mounted {
    let mounted = this.mounted.get(node)
    if (!mounted) {
      const object = new Group()
      object.userData.node = node
      mounted = { object, body: null, key: '', ownedGeometry: null }
      this.mounted.set(node, mounted)
      node.object = object
    }
    const p = node.props
    const { object } = mounted
    const vector = (value: any, fallback: number) =>
      Array.isArray(value)
        ? [value[0] ?? fallback, value[1] ?? fallback, value[2] ?? fallback]
        : [value?.x ?? fallback, value?.y ?? fallback, value?.z ?? fallback]
    object.position.fromArray(vector(p.position, 0))
    const [rx, ry, rz] = vector(p.rotation, 0)
    // The SDK hands these to DOMMatrix.rotate(): degrees, around x first. Some of
    // its texts say radians, but no released version does that.
    object.rotation.set(rx * DEGREE, ry * DEGREE, rz * DEGREE, 'ZYX')
    object.scale.fromArray(vector(p.scale, 1))
    object.visible = p.visible !== false

    const model = node.type === 'model' ? this.models.get(p.model)?.model : null
    const key = JSON.stringify([
      node.type, p.width, p.height, p.depth, p.radius, p.cornerRadius, p.model, Boolean(model),
    ])
    if (key !== mounted.key) {
      mounted.key = key
      mounted.body?.removeFromParent()
      mounted.ownedGeometry?.dispose()
      mounted.ownedGeometry = geometryFor(node)
      mounted.body = mounted.ownedGeometry
        ? new Mesh(mounted.ownedGeometry, this.fallback)
        : model ? model.object.clone(true) : null
      if (mounted.body) object.add(mounted.body)
    }
    const material = (p.materials as string[] | undefined)
      ?.map(id => this.materials.get(id))
      .find(Boolean)
    if (mounted.body && (node.type !== 'model' || material)) {
      mounted.body.traverse(child => {
        if ((child as Mesh).isMesh) (child as Mesh).material = material ?? this.fallback
      })
    }
    return mounted
  }

  hit(raycaster: Raycaster, within: (point: Vector3) => boolean) {
    const content = this.view?.content
    if (!content) return null
    for (const hit of raycaster.intersectObject(content, true)) {
      if (!within(hit.point)) continue
      for (let o: Object3D | null = hit.object; o; o = o.parent) {
        if (o.userData.node) {
          return { node: o.userData.node as EntityNode, point: hit.point, distance: hit.distance }
        }
      }
    }
    return null
  }

  dispose() {
    for (const [node, mounted] of this.mounted) {
      node.object = undefined
      mounted.object.removeFromParent()
      mounted.ownedGeometry?.dispose()
    }
    this.mounted.clear()
    for (const material of this.materials.values()) material.dispose()
    for (const { texture } of this.textures.values()) texture.dispose()
    for (const { model } of this.models.values()) if (model) disposeObject(model.object)
    this.materials.clear()
    this.textures.clear()
    this.models.clear()
    this.fallback.dispose()
  }
}

export class ContentManager {
  private readonly contents = new Map<LayerView, { kind: string; scene: DomScene; content: Content }>()
  private readonly raycaster = new Raycaster()

  constructor(
    private readonly points: number,
    private readonly onIssue: Issue,
    /** Something is shown that depends on light. */
    private readonly onLit: () => void,
  ) {}

  private readonly uploads: Array<{ texture: Texture | null; done: (() => void) | null }> = []

  private prepare(textures: Texture[]): Promise<void> {
    return new Promise(done => {
      for (const texture of textures) this.uploads.push({ texture, done: null })
      this.uploads.push({ texture: null, done })
    })
  }

  /** Once per frame: many textures at once would hold up the picture. */
  uploadNext(upload: (texture: Texture) => void) {
    const next = this.uploads.shift()
    if (next?.texture) upload(next.texture)
    next?.done?.()
  }

  update(scene: DomScene, view: LayerView) {
    const kind = view.layer.meta!.kind
    let entry = this.contents.get(view)
    if (entry && entry.kind !== kind) {
      entry.content.dispose()
      entry = undefined
    }
    if (!entry) {
      const prepare = (textures: Texture[]) => this.prepare(textures)
      const content = kind === 'model'
        ? new ModelContent(this.points, this.onIssue, this.onLit, scene.edges, prepare)
        : new RealityContent(this.points, this.onIssue, this.onLit, scene.depth, scene.edges, prepare)
      this.contents.set(view, (entry = { kind, scene, content }))
    }
    entry.content.update(view)
  }

  remove(view: LayerView) {
    this.contents.get(view)?.content.dispose()
    this.contents.delete(view)
  }

  tick(delta: number) {
    for (const { content } of this.contents.values()) content.tick(delta)
  }

  hit(ray: Ray): EntityHit | null {
    this.raycaster.ray.copy(ray)
    let nearest: EntityHit | null = null
    for (const [view, { scene, content }] of this.contents) {
      // Rays meet hidden objects too.
      if (!scene.root.parent?.visible || !view.group.visible || !view.content?.visible) continue
      const hit = content.hit?.(this.raycaster, point => scene.contains(point))
      if (hit && (!nearest || hit.distance < nearest.distance)) {
        nearest = { ...hit, scene, view }
      }
    }
    return nearest
  }

  dispose() {
    for (const { content } of this.contents.values()) content.dispose()
    this.contents.clear()
    for (const { done } of this.uploads.splice(0)) done?.()
  }
}
