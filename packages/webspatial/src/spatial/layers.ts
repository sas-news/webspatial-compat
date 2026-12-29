import { getRegistry } from './registry'
import type { SpatialElementMeta } from './registry'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** One plane in space: the page itself, or one spatialized HTML element. */
export interface Layer {
  id: number
  /** null for the page plane. */
  element: Element | null
  parent: Layer | null
  /** Nesting depth; also the paint order between overlapping planes. */
  nesting: number
  meta: SpatialElementMeta | null
  /** Layout box in viewport CSS px, before any spatial transform. */
  rect: Rect
  /** Visible part of `rect`; the rest is scrolled out of the scene window. */
  clip: Rect
  /** Part of `rect` whose pixels are kept ready: more than is seen, for scrolling. */
  paint: Rect
  /** Corner of the plane (for the page: of the document) when `paint` was measured. */
  origin: { x: number; y: number }
  /** Where planes may be seen. Only on the page plane. */
  region?: Rect
  /** Parent-plane space to this plane's space, in CSS px with +z to the viewer. */
  matrix: DOMMatrix
  /** This plane to the *live* page's viewport, used for DOM hit testing. */
  live: DOMMatrix
  /** Accumulated `--xr-back` from the page plane, ignoring transforms. */
  z: number
  depth: number
  material: string
  radii: [number, number, number, number]
  opacity: number
  visible: boolean
  /** Sticks out of an ancestor that would cut it off. */
  open?: boolean
  /** A slider that is being moved; see `createHeldLayer()`. */
  held?: boolean
}

const VISIBLE_MIN = 0.5

export function parsePx(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** `transform` combined with the individual transform properties. */
export function elementTransform(
  style: CSSStyleDeclaration,
  Matrix: typeof DOMMatrix,
): DOMMatrix | null {
  const { transform, translate, rotate, scale } = style
  const isNone = (value: string | undefined) => !value || value === 'none'
  if (isNone(transform) && isNone(translate) && isNone(rotate) && isNone(scale)) {
    return null
  }
  let matrix = new Matrix()
  const apply = (text: string) => {
    try {
      matrix = matrix.multiply(new Matrix(text))
    } catch {
      // Percentages survive in a few computed values; the box is still placed.
    }
  }
  if (!isNone(translate)) {
    const [x = '0px', y = '0px', z = '0px'] = translate.split(' ')
    apply(`translate3d(${x}, ${y}, ${z})`)
  }
  if (!isNone(rotate)) {
    const parts = rotate.split(' ')
    if (parts.length === 4) apply(`rotate3d(${parts.join(', ')})`)
    else if (parts.length === 2) {
      apply(`rotate${parts[0]!.toUpperCase()}(${parts[1]})`)
    } else apply(`rotate(${rotate})`)
  }
  if (!isNone(scale)) {
    const [x = '1', y = x, z = '1'] = scale.split(' ')
    apply(`scale3d(${x}, ${y}, ${z})`)
  }
  if (!isNone(transform)) apply(transform)
  return matrix
}

/** How the browser projects a 3D transform when it paints the ordinary page. */
export function flattened(matrix: DOMMatrix, Matrix: typeof DOMMatrix) {
  return new Matrix([
    matrix.m11,
    matrix.m12,
    matrix.m21,
    matrix.m22,
    matrix.m41,
    matrix.m42,
  ])
}

function boundsOf(matrix: DOMMatrix, w: number, h: number) {
  let x = Infinity
  let y = Infinity
  for (const [px, py] of [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h],
  ] as const) {
    x = Math.min(x, matrix.a * px + matrix.c * py + matrix.e)
    y = Math.min(y, matrix.b * px + matrix.d * py + matrix.f)
  }
  return { x, y }
}

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  }
}

export function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  )
}

/**
 * An element is spatialized when the JSX integration registered it. Without that
 * integration, an explicitly authored `--xr-back` / `--xr-background-material`
 * (different from the inherited value) is taken as the author's intent.
 */
export function isSpatialElement(
  element: Element,
  style: CSSStyleDeclaration,
  parentStyle: CSSStyleDeclaration | null,
  meta: SpatialElementMeta | undefined,
  cssDiscovery: boolean,
): boolean {
  if (meta) return true
  if (!cssDiscovery || !parentStyle) return false
  if (element.localName === 'body') return false
  for (const property of ['--xr-back', '--xr-background-material']) {
    const own = style.getPropertyValue(property).trim()
    if (
      own &&
      own !== 'none' &&
      own !== parentStyle.getPropertyValue(property).trim()
    ) {
      return true
    }
  }
  return false
}

/** Wider than any scrollbar. */
const SCROLLBAR = 32

/**
 * The page's window. Mobile browsers enlarge `innerWidth` and `innerHeight` when
 * something sticks out of the page, while the page itself is laid out as before.
 */
export function viewportSize({ innerWidth, innerHeight, document }: Window) {
  const laidOut = document.documentElement.clientWidth
  return laidOut && innerWidth - laidOut > SCROLLBAR
    ? { width: laidOut, height: Math.round((innerHeight * laidOut) / innerWidth) }
    : { width: innerWidth, height: innerHeight }
}

/** How far the page is scrolled, and how far a visitor can scroll it. */
export function pageScroll(win: Window) {
  const { documentElement: root, body } = win.document
  // A page that is being loaded again has no elements for a moment.
  if (!root) return { x: 0, y: 0, maxX: 0, maxY: 0 }
  const rootStyle = win.getComputedStyle(root)
  // <body> passes its overflow on to the window unless <html> has one.
  const style = rootStyle.overflowY === 'visible' && rootStyle.overflowX === 'visible' && body
    ? win.getComputedStyle(body) : rootStyle
  const range = (overflow: string, size: number, shown: number) =>
    (/hidden|clip/.test(overflow) ? 0 : Math.max(0, size - shown))
  return {
    x: win.scrollX,
    y: win.scrollY,
    maxX: range(style.overflowX, root.scrollWidth, root.clientWidth),
    maxY: range(style.overflowY, root.scrollHeight, viewportSize(win).height),
  }
}

/**
 * WebSpatial never cuts off what sticks out of a window. Here that holds only for
 * edges beyond which the page does not continue; at the others things scroll away.
 */
export function windowRegion(win: Window, w: number, h: number): Rect {
  const { x, y, maxX, maxY } = pageScroll(win)
  const left = maxX && x > 0 ? 0 : -w
  const top = maxY && y > 0 ? 0 : -h
  return {
    x: left, y: top,
    w: (x < maxX - 1 ? w : 2 * w) - left,
    h: (y < maxY - 1 ? h : 2 * h) - top,
  }
}

/** The region with half a window more on every side. */
function around(region: Rect, { w, h }: Rect): Rect {
  const x = Math.min(region.x, -w / 2)
  const y = Math.min(region.y, -h / 2)
  return {
    x, y,
    w: Math.max(region.x + region.w, w * 1.5) - x,
    h: Math.max(region.y + region.h, h * 1.5) - y,
  }
}

export function createRootLayer(win: Window): Layer {
  const doc = win.document
  const Matrix = (win as unknown as typeof globalThis).DOMMatrix
  const root = doc.documentElement
  const w = root.clientWidth || win.innerWidth
  const h = viewportSize(win).height
  const material = win
    .getComputedStyle(root)
    .getPropertyValue('--xr-background-material')
    .trim()
  return {
    id: 0,
    element: null,
    parent: null,
    nesting: 0,
    meta: null,
    rect: { x: 0, y: 0, w, h },
    clip: { x: 0, y: 0, w, h },
    paint: { x: 0, y: 0, w, h },
    origin: { x: -win.scrollX, y: -win.scrollY },
    region: windowRegion(win, w, h),
    matrix: new Matrix(),
    live: new Matrix(),
    z: 0,
    depth: 0,
    material: material || 'none',
    radii: [16, 16, 16, 16],
    opacity: 1,
    visible: true,
  }
}

function radius(value: string, w: number, h: number): number {
  const first = value.split(' ')[0] ?? ''
  const px = first.endsWith('%')
    ? (Math.min(w, h) * parsePx(first)) / 100
    : parsePx(first)
  return Math.min(px, w / 2, h / 2)
}

export function createElementLayer(
  win: Window,
  id: number,
  element: Element,
  style: CSSStyleDeclaration,
  owner: Layer,
  page: Layer,
): Layer {
  const Matrix = (win as unknown as typeof globalThis).DOMMatrix
  const html = element as HTMLElement
  // A fixed element is positioned against the page, never against its ancestors.
  const parent = style.position === 'fixed' ? page : owner
  const transform = elementTransform(style, Matrix)
  const box = element.getBoundingClientRect()
  const w = html.offsetWidth || box.width
  const h = html.offsetHeight || box.height
  const [ox = w / 2, oy = h / 2, oz = 0] = style.transformOrigin
    .split(' ')
    .map(parsePx)
  const pivoted = (matrix: DOMMatrix) =>
    new Matrix().translate(ox, oy, oz).multiply(matrix).translate(-ox, -oy, -oz)
  const own = transform ? pivoted(transform) : new Matrix()

  // getBoundingClientRect() includes this element's transform and those of all
  // spatial ancestors. Solve for the untransformed layout position instead: the
  // bounding box moves affinely with it.
  const projected = flattened(own, Matrix)
  const linear = new Matrix([
    parent.live.a,
    parent.live.b,
    parent.live.c,
    parent.live.d,
    0,
    0,
  ])
  const atOrigin = boundsOf(parent.live.multiply(projected), w, h)
  const dx = box.x - atOrigin.x
  const dy = box.y - atOrigin.y
  const determinant = linear.a * linear.d - linear.b * linear.c
  const x =
    Math.abs(determinant) < 1e-6
      ? dx
      : (linear.d * dx - linear.c * dy) / determinant
  const y =
    Math.abs(determinant) < 1e-6
      ? dy
      : (linear.a * dy - linear.b * dx) / determinant

  const back = parsePx(style.getPropertyValue('--xr-back'))
  const rect = { x: parent.rect.x + x, y: parent.rect.y + y, w, h }
  const { w: width, h: height } = page.rect
  const region = style.position === 'fixed'
    ? { x: -width, y: -height, w: 3 * width, h: 3 * height } : page.region!
  return {
    id,
    element,
    parent,
    nesting: parent.nesting + 1,
    meta: getRegistry(win).elements.get(element) ?? null,
    rect,
    clip: intersect(rect, region),
    paint: intersect(rect, around(region, page.rect)),
    origin: rect,
    matrix: new Matrix().translate(x, y, back).multiply(own),
    live: parent.live.multiply(new Matrix().translate(x, y)).multiply(projected),
    z: parent.z + back,
    depth: parsePx(style.getPropertyValue('--xr-depth')),
    material: style.getPropertyValue('--xr-background-material').trim() || 'none',
    radii: [
      radius(style.borderTopLeftRadius, w, h),
      radius(style.borderTopRightRadius, w, h),
      radius(style.borderBottomRightRadius, w, h),
      radius(style.borderBottomLeftRadius, w, h),
    ],
    opacity: 1, // Already part of the painted pixels.
    visible: w >= VISIBLE_MIN && h >= VISIBLE_MIN && style.visibility === 'visible',
  }
}

/** Room around a slider for a handle or shadow larger than its box. */
const HELD_MARGIN = 24

/**
 * While a slider is moved it gets a plane of its own, flat on the one it belongs
 * to, so that following the hand does not take new pixels for the whole page.
 */
export function createHeldLayer(
  win: Window, id: number, element: Element, style: CSSStyleDeclaration, owner: Layer, page: Layer,
): Layer {
  const layer = createElementLayer(win, id, element, style, owner, page)
  const { rect, matrix, live, parent } = layer
  const m = HELD_MARGIN
  const wide = { x: rect.x - m, y: rect.y - m, w: rect.w + 2 * m, h: rect.h + 2 * m }
  // `--xr-back` is that of the plane it belongs to; it applies only once.
  const back = new (win as unknown as typeof globalThis).DOMMatrix().translate(0, 0, parent!.z - layer.z)
  return {
    ...layer,
    held: true,
    meta: null,
    rect: wide,
    origin: wide,
    clip: intersect(wide, page.region!),
    paint: intersect(wide, around(page.region!, page.rect)),
    matrix: back.multiply(matrix).translate(-m, -m),
    live: live.translate(-m, -m),
    z: parent!.z,
    depth: 0,
    material: 'none',
    radii: [0, 0, 0, 0],
  }
}

/**
 * Packs planes into as few page-sized images as possible. Planes that overlap in
 * the flat layout (a parent and its child always do) must not share one.
 */
export function assignSheets(layers: readonly Layer[]): Layer[][] {
  const sheets: Layer[][] = [layers.filter(layer => layer.element === null)]
  for (const layer of layers) {
    if (!layer.element || layer.paint.w <= 0 || layer.paint.h <= 0) continue
    let index = 1
    while (sheets[index]?.some(other => overlaps(other.paint, layer.paint))) {
      index += 1
    }
    ;(sheets[index] ??= []).push(layer)
  }
  return sheets
}
