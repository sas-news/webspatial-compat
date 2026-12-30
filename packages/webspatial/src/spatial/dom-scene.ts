import {
  CustomBlending,
  DoubleSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NoColorSpace,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Plane,
  PlaneGeometry,
  ShaderMaterial,
  CanvasTexture,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import type { Object3D, Ray } from 'three'
import { createElementLayer, createHeldLayer, overlaps, viewportSize, windowRegion } from './layers'
import type { Layer, Rect } from './layers'
import { POINTS_PER_METER, getRegistry } from './registry'
import { ResourceCache } from './resources'
import {
  DocumentSnapshotter, OWN_UI, bandLasts, loadImage, paint, paintedInlineStyle, pixelBounds, shownText,
} from './snapshot'
import type { PointerStates, Snapshot } from './snapshot'
import { findMarks, markText } from './text-marks'

const LAYER_VERTEX = /* glsl */ `
#include <clipping_planes_pars_vertex>
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  #include <clipping_planes_vertex>
  gl_Position = projectionMatrix * mvPosition;
}`

// Colours stay in sRGB with premultiplied alpha from canvas to framebuffer, which
// is how the browser itself composites the page.
const LAYER_FRAGMENT = /* glsl */ `
#include <clipping_planes_pars_fragment>
uniform sampler2D map;
uniform float hasMap;
uniform vec4 atlas;
/** Full box and the shown part of it (offset, size), in CSS px. */
uniform vec2 size;
uniform vec4 part;
uniform vec4 radii;
uniform vec4 backplate;
uniform float fade;
varying vec2 vUv;
float roundedBox(vec2 p, vec2 halfSize, vec4 r) {
  float corner = p.x < 0.0 ? (p.y < 0.0 ? r.x : r.w) : (p.y < 0.0 ? r.y : r.z);
  vec2 q = abs(p) - halfSize + corner;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - corner;
}
void main() {
  #include <clipping_planes_fragment>
  vec2 at = atlas.xy + vUv * atlas.zw;
  // Scrolled beyond what is painted so far.
  vec2 off = step(at, vec2(-0.0005)) + step(vec2(1.0005), at);
  // Plain trilinear filtering picks too small a mip level for text.
  vec4 color = texture2D(map, at, -0.5) * hasMap * step(off.x + off.y, 0.5);
  float edge = roundedBox(part.xy + vUv * part.zw - size * 0.5, size * 0.5, radii);
  float inside = 1.0 - smoothstep(-fwidth(edge), fwidth(edge), edge);
  color = (color + backplate * (1.0 - color.a)) * inside * fade;
  if (color.a < 0.004) discard;
  gl_FragColor = color;
}`

/** Unit quad in CSS orientation: origin top-left, +y down, uv equal to position. */
const quad = /* @__PURE__ */ (() => {
  const geometry = new PlaneGeometry(1, 1)
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i) + 0.5
    const y = 0.5 - position.getY(i)
    position.setXY(i, x - 0.5, y - 0.5)
    uv.setXY(i, x, y)
  }
  return geometry
})()

/** The pixels of one plane. */
interface Surface {
  canvas: HTMLCanvasElement
  texture: CanvasTexture
  key: string
  /** The painted part, from the plane's corner; for the page, that of the document. */
  bounds: Rect
}

export interface LayerView {
  layer: Layer
  /** In the plane's own CSS space; carries transforms and nested planes. */
  group: Group
  mesh: Mesh<PlaneGeometry, ShaderMaterial>
  /** Position from back to front within the scene. */
  paintOrder: number
  /** Host for 3D content: metres, y up, origin at the container's centre. */
  content: Group | null
}

export interface LayerHit {
  scene: DomScene
  view: LayerView
  /** CSS px on the plane. */
  x: number
  y: number
  distance: number
  point: Vector3
}

export interface DomSceneOptions {
  pixelRatio: number
  cssDiscovery: boolean
  onIssue: (code: string, message: string) => void
  /** Depth of a volume in CSS px; 0 for a flat window. */
  depth?: number
  /** Creates or refreshes 3D content for `<Model>` and `<Reality>` planes. */
  onContent?: (scene: DomScene, view: LayerView) => void
  onContentRemoved?: (view: LayerView) => void
}

const BACKPLATE: Record<string, [number, number, number, number]> = {
  translucent: [0.36, 0.38, 0.42, 0.55],
  thin: [0.42, 0.44, 0.48, 0.4],
  regular: [0.36, 0.38, 0.42, 0.55],
  thick: [0.3, 0.32, 0.36, 0.75],
}

/** The same materials behind dark text. */
const LIGHT_GLASS = [0.93, 0.95, 0.98] as const

const scratch = new Matrix4()

/** Between two characters: relative to the field's border box, in CSS px. */
export interface TextPlace {
  offset: number
  x: number
  y: number
}

const isRich = ({ localName }: Element) => localName !== 'input' && localName !== 'textarea'

/** Pixels per CSS px when looking for them. */
const MARK_SCALE = 2

/** 3D contents scrolled far away that stay loaded. */
const MAX_PARKED = 8

/** Whether it is in a scene and none of its ancestors is hidden. */
function shown(object: Object3D): boolean {
  if (!object.parent) return false
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false
  return true
}

/** Keeps one live document mirrored as a set of planes in 3D. */
export class DomScene {
  /** CSS px space, y down. The runtime places and scales it in the world. */
  readonly root = new Group()
  readonly resources: ResourceCache
  views: LayerView[] = []
  width: number
  height: number
  /** Milliseconds spent on the last capture and rasterization. */
  lastCost = 0
  captures = 0
  /** The page is written in dark text and needs light surroundings. */
  darkText = false
  private readonly byElement = new Map<Element | null, LayerView>()
  private readonly surfaces = new Map<Element | null, Surface>()
  private snapshot: Snapshot | null = null
  /** Painted inline style of each plane's element at the last capture. */
  private painted = new Map<Element, string>()
  /** Planes only moved, or only pointer states changed; no capture needed. */
  private moved = false
  private restyled = false
  private readonly snapshotter: DocumentSnapshotter
  private readonly observer: MutationObserver
  private readonly cleanup: Array<() => void> = []
  private dirty = true
  private live = false
  private busy = false
  private headVersion = 0
  private registryVersion = -1
  private nextCapture = 0
  private disposed = false
  /** Scrolled without a `scroll` event so far. */
  private readonly untold = new Set<Element>()
  private scrollOffset = ''
  /** Top and bottom edge of the window, for 3D content that scrolls with the page. */
  readonly edges = [new Plane(), new Plane()]
  private fieldText: string | null = null
  private states: PointerStates = { hover: new Set(), active: new Set() }
  /** Everything under a pressed pointer, whether it looks different or not. */
  private pressed: ReadonlySet<Element> = new Set()
  /** The slider that was moved last, and whether it still is. */
  private slider: Element | null = null
  private held: Element | null = null
  /** Other planes wait for new pixels while a slider follows the hand. */
  private othersWait = false
  private othersAt = 0

  constructor(
    readonly win: Window,
    private readonly options: DomSceneOptions,
  ) {
    ;({ width: this.width, height: this.height } = viewportSize(win))
    const invalidate = () => this.invalidate()
    this.resources = new ResourceCache(invalidate, options.onIssue)
    this.snapshotter = new DocumentSnapshotter(
      win, this.resources, options, options.onIssue,
    )
    const doc = win.document
    const Observer = (win as unknown as typeof globalThis).MutationObserver
    this.observer = new Observer(records => {
      for (const { target, type, attributeName } of records) {
        const element = target.nodeType === 1 ? (target as Element) : target.parentElement
        if (element?.closest?.(`[${OWN_UI}]`)) continue
        if (
          type === 'attributes' && attributeName === 'style' && element &&
          this.painted.get(element) === paintedInlineStyle(element)
        ) {
          this.moved = true
          continue
        }
        if (element?.closest?.('head, style')) this.headVersion += 1
        this.dirty = true
      }
    })
    this.observer.observe(doc, {
      subtree: true, childList: true, attributes: true, characterData: true,
    })
    const listen = (target: EventTarget, type: string) => {
      target.addEventListener(type, invalidate, { capture: true, passive: true })
      this.cleanup.push(() => target.removeEventListener(type, invalidate, { capture: true }))
    }
    for (const type of [
      'input', 'change', 'load', 'focusin', 'focusout', 'toggle',
      'transitionend', 'animationend',
    ]) listen(doc, type)
    listen(win, 'resize')
    const slid = ({ target }: Event) => {
      const { localName, type } = target as HTMLInputElement
      if (localName !== 'input' || type !== 'range') return
      this.slider = target as Element
      this.updateHeld()
    }
    doc.addEventListener('input', slid, true)
    this.cleanup.push(() => doc.removeEventListener('input', slid, true))
    const told = ({ target }: Event) => {
      const element = target === doc ? doc.scrollingElement : target as Element
      if (element) this.untold.delete(element)
      // update() follows the page itself.
      if (element !== doc.scrollingElement) this.dirty = true
    }
    doc.addEventListener('scroll', told, { capture: true, passive: true })
    this.cleanup.push(() => doc.removeEventListener('scroll', told, { capture: true }))
    if (doc.fonts) listen(doc.fonts, 'loadingdone')
  }

  get depth() {
    return this.options.depth ?? 0
  }

  /** The page is being repainted, or waits for it. */
  get isBusy() {
    return this.busy || this.capturing !== null
  }

  get textures() {
    return Array.from(this.surfaces.values(), ({ texture }) => texture)
  }

  setPixelRatio(ratio: number) {
    if (ratio === this.options.pixelRatio) return
    this.options.pixelRatio = ratio
    for (const surface of this.surfaces.values()) surface.key = ''
    this.dirty = true
  }

  invalidate() {
    this.dirty = true
  }

  /** Its frame has another size; tells the page if the browser does not do so soon. */
  resized() {
    this.dirty = true
    const { win } = this
    clearTimeout(this.resizing)
    this.resizing = setTimeout(() => {
      win.removeEventListener('resize', told)
      if (!this.disposed) win.dispatchEvent(new (win as unknown as typeof globalThis).Event('resize'))
    }, 200)
    const told = () => clearTimeout(this.resizing)
    win.addEventListener('resize', told, { once: true })
  }
  private resizing: ReturnType<typeof setTimeout> | undefined

  /**
   * Shows a scrolled element at once, and tells the page about it if the browser
   * does not do so soon.
   */
  scrolled(element: Element) {
    if (element !== this.win.document.scrollingElement) this.dirty = true
    if (this.untold.has(element)) return
    this.untold.add(element)
    setTimeout(() => {
      if (!this.untold.delete(element) || this.disposed) return
      const { document: doc, Event } = this.win as Window & typeof globalThis
      const page = element === doc.scrollingElement
      ;(page ? doc : element).dispatchEvent(new Event('scroll', { bubbles: page }))
    }, 120)
  }

  /** Scrolls the page itself to a place, in CSS px. */
  scrollPage(top: number) {
    const { win } = this
    const before = win.scrollY
    win.scrollTo({ left: win.scrollX, top, behavior: 'instant' })
    const page = win.document.scrollingElement
    if (page && win.scrollY !== before) this.scrolled(page)
  }

  private updateHeld() {
    const { slider } = this
    const held = slider && this.pressed.has(slider) ? slider : null
    if (!held) this.slider = this.pressed.size > 0 ? slider : null
    if (held === this.held) return
    this.held = held
    this.othersAt = 0
    this.dirty = true
  }

  /** The last capture painted only the slider that is being moved. */
  get wasPartial() {
    return this.othersWait
  }

  setPointerStates(states: PointerStates) {
    this.pressed = states.active
    this.updateHeld()
    const next = this.snapshotter.relevant(states)
    const same = (a: ReadonlySet<Element>, b: ReadonlySet<Element>) =>
      a.size === b.size && [...a].every(element => b.has(element))
    if (same(next.hover, this.states.hover) && same(next.active, this.states.active)) return
    this.states = next
    this.restyled = true
  }

  /** Follows a drag or a scripted transform at full frame rate. */
  private relayout() {
    this.moved = false
    const { snapshot, win } = this
    if (!snapshot) return
    const page = snapshot.layers[0]!
    page.region = windowRegion(win, page.rect.w, page.rect.h)
    const pageView = this.byElement.get(null)
    if (pageView) {
      pageView.layer.region = page.region
      this.show(pageView)
    }
    for (const layer of snapshot.layers) {
      const { element, parent } = layer
      if (!element || !parent) continue
      if (!element.isConnected) {
        this.dirty = true
        return
      }
      const next = (layer.held ? createHeldLayer : createElementLayer)(
        win, layer.id, element, win.getComputedStyle(element), parent, page,
      )
      const { matrix, live, z, rect, clip } = next
      Object.assign(layer, { matrix, live, z, rect, clip })
      const view = this.byElement.get(element)
      if (!view) continue
      // While new pixels are on their way the plane still has its last layer.
      if (view.layer !== layer) Object.assign(view.layer, { matrix, live, z, rect, clip })
      this.position(view)
      this.show(view)
    }
    this.sortByDepth()
  }

  /** Called every XR frame; does the work outside the frame callback. */
  update(now: number) {
    const registry = getRegistry(this.win)
    if (registry.version !== this.registryVersion) {
      this.registryVersion = registry.version
      this.dirty = true
    }
    if (this.disposed) return
    this.followEntities()
    // Scripts may set a value without any event.
    const { value } = (this.win.document.activeElement ?? {}) as Partial<HTMLInputElement>
    const text = typeof value === 'string' ? value : null
    if (text !== this.fieldText) {
      this.fieldText = text
      this.dirty = true
    }
    // Scripts may scroll the page as well, also without an event during a session.
    const offset = `${this.win.scrollX},${this.win.scrollY}`
    if (offset !== this.scrollOffset) {
      this.scrollOffset = offset
      const { band } = this.snapshot ?? {}
      if (band && band.x === this.win.scrollX && bandLasts(band, this.win.scrollY)) this.moved = true
      else this.moved = this.dirty = true
    }
    if (this.moved) this.relayout()
    if (this.isBusy || now < this.nextCapture) return
    const others = this.othersWait && now >= this.othersAt
    if (!this.dirty && !this.live && !this.restyled && !others) return
    this.busy = true
    setTimeout(() => {
      void this.capture()
        .catch(error => {
          this.options.onIssue(
            'capture-failed',
            error instanceof Error ? error.message : String(error),
          )
        })
        .finally(() => {
          this.busy = false
          // Adaptive: spend at most about a third of the time on mirroring.
          // A slider alone is little work, and its delay is felt in the hand.
          this.nextCapture = performance.now() + Math.max(30, this.lastCost * (this.othersWait ? 1 : 2))
        })
    }, 0)
  }

  /** One at a time: an older one ending last would put back what has changed since. */
  capture(): Promise<void> {
    this.capturing ??= this.captureNow().finally(() => {
      this.capturing = null
    })
    return this.capturing
  }
  private capturing: Promise<void> | null = null

  private async captureNow(): Promise<void> {
    if (this.disposed) return
    const started = performance.now()
    const { win } = this
    let { snapshot } = this
    if (this.dirty || this.live || !snapshot) {
      this.dirty = false
      snapshot = this.snapshotter.capture(this.states, this.headVersion, this.held)
      this.snapshot = snapshot
      this.live = snapshot.live
      this.width = snapshot.layers[0]!.rect.w
      this.height = snapshot.layers[0]!.rect.h
      this.painted = new Map(snapshot.layers.flatMap(({ element }) =>
        (element ? [[element, paintedInlineStyle(element)] as const] : [])))
      // Which rules exist is only known now; drop states nothing reacts to.
      this.states = this.snapshotter.relevant(this.states)
    }
    this.restyled = false
    snapshot.setStates(this.states)

    // Only planes with new pixels are painted. All images are decoded first and
    // then drawn together with the new geometry.
    const slider = snapshot.layers.find(layer => layer.held)
    const partial = slider !== undefined && started < this.othersAt &&
      snapshot.sheets.flat().every(({ element }) => this.surfaces.has(element))
    const jobs = await Promise.all(
      (partial ? [[slider]] : snapshot.sheets).map(async members => {
        const changed = members
          .map(layer => ({ layer, key: snapshot.layerKey(layer) }))
          .filter(({ layer, key }) => this.surfaces.get(layer.element)?.key !== key)
        if (changed.length === 0) return null
        const { markup, region } = snapshot.source(changed.map(({ layer }) => layer))
        const placed = changed.map(({ layer, key }) => {
          const bounds = pixelBounds(layer)
          const { origin } = layer
          return { layer, key, bounds, local: { ...bounds, x: bounds.x - origin.x, y: bounds.y - origin.y } }
        })
        return { placed, region, image: await loadImage(win, markup, region) }
      }),
    )
    if (this.disposed) return
    for (const job of jobs) {
      for (const part of job?.placed ?? []) this.repaint(part, job!.image, job!.region)
    }
    const shown = new Set(snapshot.sheets.flat().map(layer => layer.element))
    for (const [element, surface] of this.surfaces) {
      if (shown.has(element)) continue
      surface.texture.dispose()
      this.surfaces.delete(element)
    }
    this.apply(snapshot)
    this.lastCost = performance.now() - started
    this.othersWait = partial
    if (!partial) this.othersAt = performance.now() + Math.max(300, this.lastCost * 4)
    this.captures += 1
  }

  private repaint(
    { layer: { element }, key, bounds, local }: { layer: Layer; key: string; bounds: Rect; local: Rect },
    image: HTMLImageElement, region: Rect,
  ) {
    const surface = this.surfaces.get(element)
    const canvas = surface?.canvas ?? this.win.document.createElement('canvas')
    const kept = paint(image, bounds, region, canvas, this.options.pixelRatio)
    let texture = surface?.texture
    if (!texture || !kept) {
      // Texture storage has a fixed size.
      texture?.dispose()
      texture = new CanvasTexture(canvas)
      texture.flipY = false
      texture.premultiplyAlpha = true
      texture.colorSpace = NoColorSpace
      texture.minFilter = LinearMipmapLinearFilter
      texture.magFilter = LinearFilter
      texture.anisotropy = 4
    }
    texture.needsUpdate = true
    this.surfaces.set(element, { canvas, texture, key, bounds: local })
  }

  /** A field's border box on its plane. Its own transforms are not considered. */
  boxOn(field: HTMLElement) {
    const view = this.ownerOf(field)
    if (!view) return null
    const { left, top, width, height } = field.getBoundingClientRect()
    const middle = view.layer.live.inverse()
      .transformPoint({ x: left + width / 2, y: top + height / 2 })
    return { view, x: middle.x - field.offsetWidth / 2, y: middle.y - field.offsetHeight / 2 }
  }

  /**
   * Where the characters of a field are, read from an image made like the one that
   * is shown. Browsers do not tell for their own fields, and an image may set text
   * unlike the page. Null when it cannot be read.
   */
  async textPlaces(field: HTMLElement, text: string): Promise<TextPlace[] | null> {
    const { snapshot, win } = this
    const box = this.boxOn(field)
    const layer = snapshot?.layers.find(({ element }) => element === box?.view.layer.element)
    if (!snapshot || !box || !layer) return null
    const shown = shownText(field, text)
    const { offsets, marked } = markText(shown)
    /** The snapshot may be older than the text. */
    const written = (piece: string, start: number) => (isRich(field) ? piece : shown.slice(start))
    const region = {
      x: Math.floor(layer.origin.x + box.x + (layer.element ? 0 : win.scrollX)),
      y: Math.floor(layer.origin.y + box.y + (layer.element ? 0 : win.scrollY)),
      w: Math.ceil(field.offsetWidth) + 1,
      h: Math.ceil(field.offsetHeight) + 1,
    }
    const inset = {
      x: region.x - layer.origin.x - box.x - (layer.element ? 0 : win.scrollX),
      y: region.y - layer.origin.y - box.y - (layer.element ? 0 : win.scrollY),
    }
    const style = win.getComputedStyle(field)
    const em = Number.parseFloat(style.fontSize) || 16
    const pixels = async (write: (text: string, start: number) => string, shift: number) => {
      const markup = snapshot.fieldSource(field, region, write, shift)
      if (!markup) return null
      const image = await loadImage(win, markup, region)
      const canvas = win.document.createElement('canvas')
      paint(image, region, region, canvas, MARK_SCALE)
      return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    }
    const marksAt = async (shift: number) => {
      const [plain, other] = await Promise.all([
        ...[false, true].map(visible =>
          pixels((piece, start) => marked(written(piece, start), start, visible), shift)),
      ])
      return plain && other && findMarks(plain, other, em * MARK_SCALE).map(({ x, y }) =>
        ({ x: x / MARK_SCALE + inset.x, y: y / MARK_SCALE + inset.y }))
    }
    let marks = await marksAt(0)
    if (marks && marks.length !== offsets.length && field.localName === 'input') {
      // Wider than its field, which shows one part after the other.
      const left = field.clientLeft + (Number.parseFloat(style.paddingLeft) || 0)
      const inner = field.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0)
      const step = inner * 0.8
      const all: Array<{ x: number; y: number }> = []
      for (let part = 0; part < 16 && step > em && all.length < offsets.length; part += 1) {
        const found = await marksAt(part * step + 0.01)
        for (const { x, y } of found ?? []) {
          const at = x + part * step
          const last = all.at(-1)
          if (x < left + inner * 0.95 && (!last || at > last.x + 1)) all.push({ x: at, y })
        }
      }
      marks = all
    }
    if (marks?.length !== offsets.length) return null
    return marks.map((mark, i) => ({ ...mark, offset: offsets[i]! }))
  }

  /** Opacity by animations, also of the planes it is on. */
  private fadeOf(layer: Layer): number {
    const { fades } = getRegistry(this.win)
    let fade = 1
    for (let on: Layer | null = layer; on; on = on.parent) fade *= (on.element && fades.get(on.element)) ?? 1
    return fade
  }

  /** Shows the part of a plane that is within the window. */
  private show(view: LayerView) {
    const { layer, mesh, content } = view
    const { clip, rect, element } = layer
    const { uniforms } = mesh.material
    mesh.visible = clip.w > 0 && clip.h > 0
    if (content) {
      const { region, rect: page } = this.byElement.get(null)?.layer ?? layer
      const near = region
        ? { x: region.x - page.w / 2, y: region.y - page.h / 2, w: region.w + page.w, h: region.h + page.h }
        : rect
      content.visible = overlaps(rect, near)
    }
    const fade = this.fadeOf(layer)
    uniforms.fade!.value = fade
    if (content && fade === 0) content.visible = false
    if (!mesh.visible) return
    mesh.position.set(
      clip.x - rect.x + clip.w / 2,
      clip.y - rect.y + clip.h / 2,
      // Coplanar planes (--xr-back: 0) need a hair of separation.
      layer.nesting * 0.5,
    )
    mesh.scale.set(clip.w, clip.h, 1)
    uniforms.size!.value.set(rect.w, rect.h)
    uniforms.part!.value.set(clip.x - rect.x, clip.y - rect.y, clip.w, clip.h)
    const surface = this.surfaces.get(element)
    if (!surface) return
    const { bounds } = surface
    const x = clip.x + (element ? -rect.x : this.win.scrollX)
    const y = clip.y + (element ? -rect.y : this.win.scrollY)
    uniforms.map!.value = surface.texture
    uniforms.hasMap!.value = 1
    uniforms.atlas!.value.set(
      (x - bounds.x) / bounds.w, (y - bounds.y) / bounds.h, clip.w / bounds.w, clip.h / bounds.h,
    )
    // A plane larger than what is painted around the window.
    if (
      element && (x < bounds.x - 1 || y < bounds.y - 1 ||
        x + clip.w > bounds.x + bounds.w + 1 || y + clip.h > bounds.y + bounds.h + 1)
    ) this.dirty = true
  }

  /** Before each frame: windows may have been moved. */
  placeEdges() {
    const { region, rect } = this.byElement.get(null)?.layer ?? {}
    const FAR = 1e6
    // Where the page does not go on, things may stick out.
    const top = region && region.y >= 0 ? 0 : -FAR
    const bottom = region && rect && region.y + region.h <= rect.h ? rect.h : FAR
    const [upper, lower] = this.edges as [Plane, Plane]
    upper.set(new Vector3(0, 1, 0), -top).applyMatrix4(this.root.matrixWorld)
    lower.set(new Vector3(0, -1, 0), bottom).applyMatrix4(this.root.matrixWorld)
  }

  /** Whether a point in the world is not cut off by the window. */
  contains(point: Vector3): boolean {
    return this.edges.every(edge => edge.distanceToPoint(point) >= 0)
  }

  private apply(snapshot: Snapshot) {
    const { document: doc } = this.win
    const [r = 0, g = 0, b = 0] = (
      this.win.getComputedStyle(doc.body ?? doc.documentElement).color.match(/[\d.]+/g) ?? []
    ).map(Number)
    this.darkText = 0.299 * r + 0.587 * g + 0.114 * b < 128
    const stale = new Set(this.byElement.keys())
    this.views = []
    for (const layer of snapshot.layers) {
      const { element, paint: ready } = layer
      const kind = layer.meta?.kind ?? 'element'
      let view = this.byElement.get(element)
      // Loaded 3D content is kept: it takes long to come back.
      if (!layer.visible || (element && !view?.content && (ready.w <= 0 || ready.h <= 0))) continue
      stale.delete(element)
      if (!view) {
        view = this.createView(layer)
        this.byElement.set(element, view)
      }
      view.layer = layer
      view.group.visible = true
      this.views.push(view)

      if (kind !== 'attachment') {
        const parent = layer.parent && this.byElement.get(layer.parent.element)
        ;(parent?.group ?? this.root).add(view.group)
      }
      this.position(view)

      const { mesh } = view
      const { uniforms } = mesh.material
      uniforms.radii!.value.set(...layer.radii)
      this.setBackplate(uniforms.backplate!.value, layer)

      if (kind === 'model' || kind === 'reality') {
        if (!view.content) {
          view.content = new Group()
          view.group.add(view.content)
        }
        this.options.onContent?.(this, view)
      }
      this.show(view)
    }
    let parked = 0
    for (const element of [...stale].reverse()) {
      const view = this.byElement.get(element)!
      // Scrolled so far away that the snapshot leaves it out, not taken away.
      if (view.content && element?.isConnected && element.getClientRects().length && parked < MAX_PARKED) {
        parked += 1
        view.group.visible = false
        continue
      }
      this.byElement.delete(element)
      this.removeView(view)
    }
    this.sortByDepth()
  }

  /** Places a plane on its parent. */
  private position({ layer, group }: LayerView) {
    if (layer.meta?.kind === 'attachment') {
      // Centred on its entity, whose space is in metres with y up.
      const size = 1 / POINTS_PER_METER
      group.matrix.makeScale(size, -size, size)
        .multiply(scratch.makeTranslation(-layer.rect.w / 2, -layer.rect.h / 2, 0))
    } else group.matrix.fromArray(layer.matrix.toFloat64Array())
    group.matrixWorldNeedsUpdate = true
  }

  /** Attachments follow entities, which come and go without any change to the page. */
  private followEntities() {
    let any = false
    for (const { layer, group } of this.views) {
      if (layer.meta?.kind !== 'attachment') continue
      const holder = (layer.meta.entity?.object as Object3D | undefined) ?? null
      if (group.parent !== holder) {
        if (holder) holder.add(group)
        else group.removeFromParent()
      }
      any ||= holder !== null
    }
    if (any) this.sortByDepth()
  }

  /** Translucent planes blend correctly only when painted from back to front. */
  private sortByDepth() {
    const depths = new Map<Layer, { matrix: Matrix4; z: number }>()
    for (const { layer, group } of this.views) {
      if (layer.meta?.kind === 'attachment') {
        const matrix = this.root.matrixWorld.clone().invert().multiply(group.matrixWorld)
        const { z } = new Vector3(layer.rect.w / 2, layer.rect.h / 2, 0).applyMatrix4(matrix)
        depths.set(layer, { matrix, z })
        continue
      }
      const parent = layer.parent && depths.get(layer.parent)
      const matrix = parent ? parent.matrix.clone().multiply(group.matrix) : group.matrix.clone()
      const center = new Vector3(layer.rect.w / 2, layer.rect.h / 2, layer.nesting * 0.5)
      // On a tilted parent the centre of a child may be farther away although
      // the child lies on top of it everywhere.
      const above = parent && center.clone().applyMatrix4(group.matrix).z >= 0
      const own = center.applyMatrix4(matrix).z
      const z = above ? Math.max(own, parent.z + 1e-3) : own
      depths.set(layer, { matrix, z })
    }
    const z = (view: LayerView) => depths.get(view.layer)!.z
    // The page plane may only be overtaken by planes pushed behind it; equal
    // depths keep document order, as the sort is stable.
    this.views = [...this.views].sort((a, b) => z(a) - z(b))
    this.views.forEach((view, index) => {
      view.paintOrder = index
    })
  }

  private setBackplate(target: Vector4, layer: Layer) {
    const known = BACKPLATE[layer.material]
    let color: readonly number[] = [0, 0, 0, 0]
    if (known) color = this.darkText ? [...LIGHT_GLASS, known[3]] : known
    else if (!layer.element && layer.material === 'none') {
      const dark = this.win
        .getComputedStyle(this.win.document.documentElement)
        .colorScheme.includes('dark') &&
        this.win.matchMedia('(prefers-color-scheme: dark)').matches
      color = dark ? [0.07, 0.07, 0.07, 1] : [1, 1, 1, 1]
    }
    const [r = 0, g = 0, b = 0, a = 0] = color
    target.set(r * a, g * a, b * a, a)
  }

  private createView(layer: Layer): LayerView {
    const material = new ShaderMaterial({
      vertexShader: LAYER_VERTEX,
      fragmentShader: LAYER_FRAGMENT,
      uniforms: {
        map: { value: null },
        hasMap: { value: 0 },
        atlas: { value: new Vector4(0, 0, 1, 1) },
        size: { value: new Vector2(1, 1) },
        part: { value: new Vector4(0, 0, 1, 1) },
        radii: { value: new Vector4() },
        backplate: { value: new Vector4() },
        fade: { value: 1 },
      },
      transparent: true,
      clipping: true,
      // The others are cut to size; these are anywhere in the scene.
      clippingPlanes: layer.meta?.kind === 'attachment' ? this.edges : null,
      side: DoubleSide,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
    })
    const mesh = new Mesh(quad, material)
    // Rays are matched in intersect(); 3D content around an attachment must not see it.
    mesh.raycast = () => {}
    const group = new Group()
    group.matrixAutoUpdate = false
    group.add(mesh)
    return { layer, group, mesh, paintOrder: 0, content: null }
  }

  private removeView(view: LayerView) {
    if (view.content) this.options.onContentRemoved?.(view)
    view.group.removeFromParent()
    view.mesh.material.dispose()
  }

  viewFor(element: Element | null): LayerView | undefined {
    return this.byElement.get(element)
  }

  /** The plane whose pixels contain this element. */
  ownerOf(element: Element): LayerView | undefined {
    for (let e: Element | null = element; e; ) {
      const view = this.byElement.get(e)
      if (view) return view
      e = e.parentElement ??
        ((e.getRootNode() as ShadowRoot).host as Element | undefined) ?? null
    }
    return this.byElement.get(null)
  }

  /** Planes crossed by a world-space ray, nearest first. */
  intersect(ray: Ray): LayerHit[] {
    const hits: LayerHit[] = []
    const local = ray.clone()
    for (const view of this.views) {
      if (!view.mesh.visible || !shown(view.group)) continue
      scratch.copy(view.group.matrixWorld).invert()
      local.copy(ray).applyMatrix4(scratch)
      const { origin, direction } = local
      if (Math.abs(direction.z) < 1e-9) continue
      const t = (view.mesh.position.z - origin.z) / direction.z
      if (t <= 0) continue
      const x = origin.x + direction.x * t
      const y = origin.y + direction.y * t
      const { rect, clip } = view.layer
      const px = x + rect.x
      const py = y + rect.y
      if (px < clip.x || py < clip.y || px > clip.x + clip.w || py > clip.y + clip.h) continue
      const point = new Vector3(x, y, view.mesh.position.z).applyMatrix4(view.group.matrixWorld)
      if (view.layer.meta?.kind === 'attachment' && !this.contains(point)) continue
      hits.push({
        scene: this, view, x, y, point,
        distance: point.distanceTo(ray.origin),
      })
    }
    return hits.sort((a, b) => a.distance - b.distance)
  }

  /** The live element painted at a point of a plane, or null for empty space. */
  elementAt(view: LayerView, x: number, y: number): Element | null {
    const { live, element, material } = view.layer
    const vx = live.a * x + live.c * y + live.e
    const vy = live.b * x + live.d * y + live.f
    const doc = this.win.document
    for (let candidate of doc.elementsFromPoint(vx, vy)) {
      while (candidate.shadowRoot) {
        const inner = candidate.shadowRoot.elementFromPoint(vx, vy)
        if (!inner || inner === candidate) break
        candidate = inner
      }
      if (candidate.closest(`[${OWN_UI}]`)) continue
      if (this.ownerOf(candidate) !== view) continue
      if (
        !element && material === 'transparent' &&
        (candidate === doc.documentElement || candidate === doc.body)
      ) return null // A windowless scene has no plane behind its elements.
      return candidate
    }
    // The browser itself finds nothing outside the window.
    if (element && (vx < 0 || vy < 0 || vx >= this.width || vy >= this.height)) {
      const inside = Array.from(element.querySelectorAll('*')).reverse().find(candidate => {
        const box = candidate.getBoundingClientRect()
        if (vx < box.left || vx >= box.right || vy < box.top || vy >= box.bottom) return false
        const style = this.win.getComputedStyle(candidate)
        return style.pointerEvents !== 'none' && style.visibility === 'visible' && this.ownerOf(candidate) === view
      })
      if (inside) return inside
    }
    return element ?? (material === 'transparent' ? null : doc.documentElement)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.observer.disconnect()
    for (const undo of this.cleanup) undo()
    for (const view of this.byElement.values()) this.removeView(view)
    this.byElement.clear()
    this.views = []
    for (const { texture } of this.surfaces.values()) texture.dispose()
    this.surfaces.clear()
    this.snapshot = null
    this.resources.dispose()
    this.root.removeFromParent()
  }
}
