import {
  BackSide,
  CanvasTexture,
  CircleGeometry,
  Color,
  GridHelper,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Quaternion,
  Ray,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { Material, Object3D, ShaderMaterial, Texture, WebGLRenderTarget, XRTargetRaySpace } from 'three'
import type { XRSessionLike, WebXrRuntimeHandle } from '../internal'
import type {
  SpatialCompatCompatibilityIssue,
  SpatialCompatDiagnostics,
  SpatialCompatSpatialOptions,
} from '../types'
import { trackSessionFrames } from './frame-tracking'
import { ContentManager } from './content3d'
import type { EntityHit } from './content3d'
import { DomPointer, textFieldAt } from './dom-pointer'
import { DomScene } from './dom-scene'
import type { LayerHit } from './dom-scene'
import { PointerVisuals } from './pointer-visuals'
import {
  installFramePump, installNavigation, installPointerCapture, installTextFocus,
} from './page-hooks'
import { GPU_LEVELS, PAGE_LEVELS, Quality } from './quality'
import { loadSceneDefaults } from './scene-defaults'
import type { SceneDefaults } from './scene-defaults'
import { POINTS_PER_METER, SCENE_FRAME_ATTRIBUTE, getRegistry, setSessionBridge } from './registry'
import type {
  EntityNode,
  SceneConfig,
  SessionBridge,
  SpatialEventHandlers,
  SpatialEventName,
  SpatialEventOptions,
  Vec3,
} from './registry'
import { pageScroll, viewportSize } from './layers'
import { FieldCaret } from './field-caret'
import { LeaveNotice } from './leave-notice'
import type { NoticeAction } from './leave-notice'
import { SceneKeyboard } from './scene-keyboard'
import { OWN_UI, imageFonts } from './snapshot'
import { TextEditor } from './text-editor'
import { TextInput } from './text-input'
import {
  CORNER_GAP, CORNER_INSET, LINE_OFFSET, createBarGeometry, createCornerGeometry, createLineGeometry, createOutline, setLineLength,
} from './window-frame'

/** WebSpatial's own fallback calibration: 1360 pt equal one metre. */
const DRAG_THRESHOLD = 0.015
const TAP_TOLERANCE = 0.05
const POINTER_ID_BASE = 7001
const MAX_SCENES = 6
const MAX_ISSUES = 100
const MAX_EVENTS = 80
const MIN_WINDOW_SCALE = 0.4
const MAX_WINDOW_SCALE = 3
const MIN_WINDOW_SIZE = [240, 160] as const
const MAX_WINDOW_SIZE = 2400
/** How long the outline of a new size waits for the page to have it. */
const RESIZE_PATIENCE = 4000
/** Input that closed a system overlay must not reach the page behind it. */
const RESUME_DELAY = 300
const DARK_SURROUNDINGS = 0x1c222b
const LIGHT_SURROUNDINGS = 0xb4bfcb

/** Relative to the headset's recommended size; most of it is only used when time allows. */
const FRAMEBUFFER_SCALE = 1.35
const CALM_FRAME_RATE = 72

type ChromeAction = 'move' | 'close' | 'surroundings' | 'back' | 'forward' | 'reload' | 'scroll' | 'resize'

let shared: WebGLRenderer | null = null

/**
 * One renderer serves all sessions of the page. Giving up a WebGL context while
 * the browser is still taking down the session that used it is a risk.
 */
function acquireRenderer(): WebGLRenderer {
  if (shared && !shared.getContext().isContextLost()) return shared
  shared?.dispose()
  shared = new WebGLRenderer({ antialias: true, alpha: true })
  shared.xr.enabled = true
  return shared
}

function remember(win: Window, name: string, value: unknown) {
  try {
    win.localStorage.setItem(`spatial-compat:${name}`, JSON.stringify(value))
  } catch {
    // Storage may be full or blocked; the choice then lasts for the session.
  }
}

function recall(win: Window, name: string): any {
  try {
    return JSON.parse(win.localStorage.getItem(`spatial-compat:${name}`) ?? 'null')
  } catch {
    return null
  }
}

/** One spatial scene: a document in a movable frame. */
interface SceneWindow {
  holder: Group
  chrome: Group
  bar: Mesh
  button: Mesh
  /** Shows or hides the room; only where the session can. */
  room: Mesh | null
  /** Back, forward and reload, above the window. */
  browse: { back: Mesh; forward: Mesh; reload: Mesh }
  /** Beside the window while its page is longer than it. */
  scrollbar: { track: Mesh; thumb: Mesh }
  /** Changes the size of the page; only where that is possible. */
  corner: Mesh
  outline: Mesh
  /**
   * The size it is being given: the page is laid out and painted anew only when the
   * corner is let go, `until` then tells how long to wait for that.
   */
  preview: { width: number; height: number; until: number | null } | null
  /** The size it was asked to stay within, in CSS px. */
  limits: { min: [number, number]; max: [number, number] }
  /** While the visitor changes its size, its top left corner stays where it is. */
  anchor: { position: Vector3; width: number; height: number } | null
  /** How far the page scrolls, in CSS px, and when that was read. */
  extent: { max: number; readAt: number }
  /** The page this one was opened from in place, to go back to. */
  origin: SceneWindow | null
  /** The page gone back from, to go forward to. */
  ahead: string | null
  dom: DomScene | null
  win: Window
  name: string
  frame: HTMLIFrameElement | null
  /** Of a volume, in CSS px; its page is the back of it. 0 for a window. */
  depth: number
  placed: boolean
  /** Closed by the visitor while other scenes stay; its page keeps running. */
  closed: boolean
  /** Size chosen by the visitor, on top of `windowScale`. */
  scale: number
  unhook: (() => void) | null
  pump: { pump(): void; restore(): void } | null
}

/** Receivers of one gesture, innermost first. */
interface GestureTarget {
  receivers: Array<{ events: SpatialEventHandlers; currentTarget: unknown }>
  target: unknown
  owner: object
  options?: SpatialEventOptions
  /** Space of `translation` and `quaternion`: the target's direct parent. */
  parentSpace: Object3D
  /** Space of `offsetX/Y/Z`. */
  localSpace: Object3D
  window: SceneWindow
}

interface Gesture {
  target: GestureTarget | null
  start: Vector3
  distance: number
  dragging: boolean
}

interface Input {
  index: number
  controller: XRTargetRaySpace
  source: XRInputSource | null
  ray: Ray
  line: Mesh
  cursor: Group
  setPressed: (pressed: boolean) => void
  grip: Mesh
  hand: { mesh: Object3D; update(): void }
  releaseVisuals: () => void
  pointer: DomPointer
  layerHit: LayerHit | null
  entityHit: EntityHit | null
  chromeHit: { window: SceneWindow; action: ChromeAction } | null
  /** Pointing at the keyboard in the scene. */
  onKeyboard: boolean
  /** The current press belongs to that keyboard. */
  typing: boolean
  /** Pointing at the bar that carries the keyboard. */
  onKeyboardBar: boolean
  /** Pointing at the question about leaving. */
  notice: NoticeAction | null
  /** Carrying the keyboard. */
  carry: { distance: number; offset: Vector3 } | null
  gesture: Gesture | null
  grab: { window: SceneWindow; distance: number; offset: Vector3 } | null
  /** Dragging a scrollbar; `offset` from the point held to the middle of the thumb. */
  slide: { window: SceneWindow; offset: number } | null
  /** Dragging the corner of a window; `x`, `y`: where on its plane that began. */
  resize: { window: SceneWindow; x: number; y: number; width: number; height: number } | null
  /** Between the start of a press and its first end event. */
  pressing: boolean
}

/** Both hands holding one scene window. */
interface PairGrab {
  window: SceneWindow
  inputs: [Input, Input]
  span: number
  scale: number
  middle: Vector3
  position: Vector3
}

interface PairGesture {
  target: GestureTarget
  inputs: [Input, Input]
  start: Vector3
}

function parseSize(value: unknown, fallback: number, volume: boolean): number {
  // Plain numbers are px in WebSpatial, but volumes get written in metres as well.
  if (typeof value === 'number' && value > 0) {
    return volume && value < 10 ? value * POINTS_PER_METER : value
  }
  if (typeof value !== 'string') return fallback
  const parsed = Number.parseFloat(value)
  if (!(parsed > 0)) return fallback
  return /\dm$/.test(value.trim()) ? parsed * POINTS_PER_METER : parsed
}

const plain = (v: Vector3): Vec3 => ({ x: v.x, y: v.y, z: v.z })

export function createWebXrRuntime(
  session: XRSessionLike,
  onVisibilityChange: (visibilityState: string | null) => void,
  host?: HTMLElement,
  options: SpatialCompatSpatialOptions = {},
): WebXrRuntimeHandle {
  if (!host) throw new Error('The spatial runtime needs a page document')
  const mainWindow = host.ownerDocument.defaultView as Window
  const scale = options.windowScale ?? 1.6
  const distance = options.distance ?? 1.4
  const unit = scale / POINTS_PER_METER

  let disposed = false
  const issues: SpatialCompatCompatibilityIssue[] = []
  const issueKeys = new Set<string>()
  const report = (code: string, message: string) => {
    const key = `${code}|${message}`
    if (issueKeys.has(key) || issues.length >= MAX_ISSUES) return
    issueKeys.add(key)
    const issue: SpatialCompatCompatibilityIssue = {
      code, message,
    }
    issues.push(issue)
    try {
      options.onIssue?.({ ...issue })
    } catch {
      // Observers cannot interrupt the runtime.
    }
  }

  const world = new Scene()
  const surroundings = new Color(options.background ?? DARK_SURROUNDINGS)
  // The room is visible through everything that is left transparent.
  const blendMode = (session as unknown as XRSession).environmentBlendMode
  const mixedReality = blendMode === 'alpha-blend' || blendMode === 'additive'
  if (!mixedReality) world.background = surroundings
  // With a room behind it, the virtual space is a sphere that can be taken away.
  const remembered: unknown = recall(mainWindow, 'surroundings')
  let roomVisible = mixedReality && (options.surroundings
    ? options.surroundings === 'room' : remembered !== 'virtual')
  const sky = new Mesh(
    new SphereGeometry(40, 24, 16),
    new MeshBasicMaterial({ color: surroundings, side: BackSide, depthWrite: false }),
  )
  sky.renderOrder = -1
  sky.frustumCulled = false
  if (mixedReality) world.add(sky)
  const grid = new GridHelper(16, 16, 0x46505e, 0x2c343f)
  grid.material.transparent = true
  grid.material.opacity = 0.35
  world.add(grid)
  const camera = new PerspectiveCamera(70, 1, 0.05, 60)
  const renderer = acquireRenderer()
  // 3D content that scrolls out of its window is cut off at the edge.
  renderer.localClippingEnabled = true
  const saved = recall(mainWindow, 'quality')
  const quality = new Quality({ gpu: saved?.gpu ?? 2, page: saved?.page ?? 2 })
  // Settings given by the site stay as they are; the others follow the frame rate.
  const gpuLevel = () => GPU_LEVELS[quality.levels.gpu]!
  const viewportScale = () => (options.resolutionScale === undefined ? gpuLevel().viewport : 1)
  const foveation = () => options.foveation ?? gpuLevel().foveation
  const pixelRatio = () => options.pixelRatio ?? PAGE_LEVELS[quality.levels.page]!
  renderer.xr.setFramebufferScaleFactor(
    // Where a running session cannot be scaled, the next one starts at the right size.
    options.resolutionScale ?? FRAMEBUFFER_SCALE * (saved?.fixedViewport ? viewportScale() : 1),
  )
  renderer.xr.setFoveation(foveation())
  /** Light from all around, as RealityKit gives; made once a model needs it. */
  let light: { room: Scene & { dispose(): void } } | WebGLRenderTarget | null = null
  let lightWanted = false
  const content = new ContentManager(POINTS_PER_METER, report, () => {
    if (lightWanted) return
    lightWanted = true
    void import('three/addons/environments/RoomEnvironment.js').then(({ RoomEnvironment }) => {
      if (!disposed) light = { room: new RoomEnvironment() }
    }, error => report('light-failed', String(error)))
  })
  /** Renders, so it belongs into a frame of the session. */
  function makeLight() {
    if (!light || !('room' in light)) return
    const { room } = light
    const generator = new PMREMGenerator(renderer)
    // With the session's cameras it would end up in the eyes.
    renderer.xr.enabled = false
    try {
      light = generator.fromScene(room, 0.04)
    } finally {
      renderer.xr.enabled = true
    }
    world.environment = light.texture
    // Nothing dims bright spots later; at full strength pale textures turn white.
    world.environmentIntensity = 0.7
    generator.dispose()
    room.dispose()
  }
  const windows: SceneWindow[] = []
  const frameTracking = trackSessionFrames(session, () => disposed)
  const head = new Vector3(0, 1.5, 0)
  const headRotation = new Quaternion()
  let pair: PairGesture | null = null
  let pairGrab: PairGrab | null = null

  // --- Diagnostics ----------------------------------------------------------

  const startedAt = performance.now()
  const events: string[] = []
  const frames = { count: 0, total: 0, slow: 0, worst: 0 }
  const captures = { count: 0, total: 0, worst: 0 }
  const log = (text: string) => {
    if (events.length >= MAX_EVENTS) events.shift()
    const entry = `${((performance.now() - startedAt) / 1000).toFixed(1)}s ${text}`
    events.push(entry)
    try {
      options.onEvent?.(entry)
    } catch {
      // Observers cannot interrupt the runtime.
    }
  }

  /** False while the system keyboard or menu is in front and owns all input. */
  const interactive = () =>
    (session.visibilityState ?? 'visible') === 'visible' && performance.now() >= resumeAt
  let resumeAt = 0

  const chromeMaterial = (map: Texture | null = null) =>
    new MeshBasicMaterial({ color: 0x9aa7ba, map, transparent: true, opacity: 0.7 })
  const chromeOf = ({ bar, button, room, browse, scrollbar, corner }: SceneWindow) =>
    [bar, button, ...(room ? [room] : []), browse.back, browse.forward, browse.reload,
      scrollbar.track, scrollbar.thumb, corner]
  const barGeometry = createBarGeometry(0.22, 0.018)
  const buttonGeometry = new CircleGeometry(0.024, 32)
  const cornerGeometry = createCornerGeometry()
  /** A white disc with the glyph cut out; the material tints it. */
  const icon = (glyph: string) => {
    const canvas = mainWindow.document.createElement('canvas')
    canvas.width = canvas.height = 96
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, 96, 96)
    context.globalCompositeOperation = 'destination-out'
    context.font = `700 ${glyph.length > 1 ? 40 : 60}px system-ui, sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    if (glyph === '↻') {
      // Fonts place this one off the middle, each in its own way.
      context.lineWidth = 8
      context.beginPath()
      context.arc(48, 48, 20, -0.2 * Math.PI, 1.5 * Math.PI)
      context.stroke()
      context.beginPath()
      context.moveTo(46, 16)
      context.lineTo(63, 28)
      context.lineTo(46, 40)
      context.fill()
    } else {
      const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = context.measureText(glyph)
      context.fillText(glyph, 48, 48 + (up - down) / 2)
    }
    return new CanvasTexture(canvas)
  }
  const icons = { close: icon('✕'), room: icon('MR'), virtual: icon('VR'), back: icon('←'), forward: icon('→'), reload: icon('↻') }
  let textInput: TextInput | null = null
  const keyboard = new SceneKeyboard(mainWindow.document, () => closeKeyboard(),
    options.rememberPlacement === false ? null : recall(mainWindow, 'keyboard'))
  const caret = new FieldCaret(log)
  imageFonts.log = log
  const notice = new LeaveNotice(mainWindow.document)
  world.add(notice.mesh)
  /** The other site the visitor chose to leave for. */
  let outside: string | null = null
  world.add(keyboard.group)
  const visuals = new PointerVisuals()

  const inputs: Input[] = [0, 1].map(index => {
    const controller = renderer.xr.getController(index)
    const gripSpace = renderer.xr.getControllerGrip(index)
    const handSpace = renderer.xr.getHand(index)
    const line = visuals.createRay()
    const { cursor, setPressed, dispose: releaseVisuals } = visuals.createCursor()
    const grip = visuals.createGrip()
    const hand = visuals.createHand(handSpace)
    grip.visible = hand.mesh.visible = false
    controller.add(line)
    gripSpace.add(grip)
    handSpace.add(hand.mesh)
    world.add(controller, gripSpace, handSpace, cursor)
    return {
      index, controller, source: null, ray: new Ray(), line, cursor,
      setPressed, grip, hand, releaseVisuals,
      pointer: new DomPointer(POINTER_ID_BASE + index, index === 0, report, (field, at) => openKeyboard(field, false, at)),
      layerHit: null, entityHit: null, chromeHit: null, onKeyboard: false, typing: false,
      onKeyboardBar: false, carry: null, notice: null,
      gesture: null, grab: null, slide: null, resize: null,
      pressing: false,
    }
  })

  // --- Text input -----------------------------------------------------------

  /** The headset's keyboard erases without page focus, but its text is dropped. */
  const usesSystemKeyboard = () =>
    options.keyboard === 'system' || (
      options.keyboard !== 'built-in' && mainWindow.document.hasFocus() &&
      (session as { isSystemKeyboardSupported?: boolean }).isSystemKeyboardSupported === true
    )

  /** `early`: within a press, before the page learns that it is complete. */
  function openKeyboard(field: HTMLElement, early = false, at: { x: number; y: number } | null = null) {
    if (disposed) return
    if (!usesSystemKeyboard()) {
      const { holder, dom } = windows.find(({ win }) => win.document === field.ownerDocument) ?? primary
      if (keyboard.editor?.field !== field) {
        closeKeyboard()
        keyboard.open(new TextEditor(field), head, holder.position)
        log(`built-in keyboard for <${field.localName}>, page ${mainWindow.document.hasFocus() ? 'focused' : 'not focused'}`)
      }
      const { editor } = keyboard
      if (!at || !dom || !editor) return
      const { value } = editor
      void caret.offsetAt(dom, editor, at).then(offset => {
        if (offset !== null && keyboard.editor === editor && editor.value === value) keyboard.moveCaret(offset)
      })
      return
    }
    if (textInput?.field !== field) {
      closeKeyboard()
      const opened = new TextInput(field, mainWindow.document, log, () => {
        if (textInput === opened) textInput = null
      })
      textInput = opened
      opened.focus()
    }
    if (!early) textInput.announce()
  }

  function closeKeyboard() {
    textInput?.close()
    textInput = null
    if (!keyboard.editor) return
    for (const input of inputs) endCarry(input)
    keyboard.close()
    caret.clear()
    log('built-in keyboard closed')
  }

  // --- Scenes -------------------------------------------------------------

  const bridge: SessionBridge = {
    pointsPerMeter: POINTS_PER_METER / scale,
    convertCoordinate(position, from, to) {
      const source = sceneMatrix(from)
      const destination = sceneMatrix(to)
      if (!source || !destination) return null
      const v = new Vector3(position.x, position.y, position.z)
        .applyMatrix4(source)
        .applyMatrix4(destination.invert())
      return plain(v)
    },
  }

  /** Target space to scene px. Layout only: transforms do not move coordinates. */
  function sceneMatrix(target: any): Matrix4 | null {
    if (windows.some(w => w.win === target)) return new Matrix4()
    const node = target?.node as EntityNode | undefined
    for (const { dom } of windows) {
      if (!dom) continue
      if (!node) {
        const layer = dom.viewFor(target as Element)?.layer
        if (layer) return new Matrix4().makeTranslation(layer.rect.x, layer.rect.y, layer.z)
        continue
      }
      const object = node.object as Object3D | undefined
      const view = object && dom.views.find(v => {
        for (let o: Object3D | null = object; o; o = o.parent) if (o === v.content) return true
        return false
      })
      if (!object || !view) continue
      object.updateWorldMatrix(true, false)
      const { rect, z } = view.layer
      return new Matrix4()
        .makeTranslation(rect.x, rect.y, z)
        .multiply(view.content!.matrix)
        .multiply(view.content!.matrixWorld.clone().invert())
        .multiply(object.matrixWorld)
    }
    return null
  }

  function attachDocument(target: SceneWindow, win: Window) {
    detachDocument(target)
    target.win = win
    target.dom = new DomScene(win, {
      pixelRatio: pixelRatio(),
      cssDiscovery: options.cssDiscovery ?? true,
      depth: target.depth,
      onIssue: report,
      onContent: (scene, view) => content.update(scene, view),
      onContentRemoved: view => content.remove(view),
    })
    target.holder.add(target.dom.root)
    target.pump = installFramePump(win)
    const releaseCapture = installPointerCapture(win, inputs.map(input => input.pointer))
    const releaseNavigation = installNavigation(
      win,
      (url, name) => openScene(win, url, name),
      url => navigate(target, url),
    )
    const onText = (event: Event) => {
      const { type, target: field } = event
      const element = field as Element | null
      if (element?.nodeType !== 1 || !textFieldAt(element)) return
      const { length } = String((element as HTMLInputElement).value ?? element.textContent)
      log(`${type} <${element.localName}> length ${length}`)
      // Focus given by the browser itself would open the headset's keyboard.
      if (type === 'focusin' && event.isTrusted && !element.closest(`[${OWN_UI}]`)) {
        ;(element as HTMLElement).blur()
        openKeyboard(element as HTMLElement)
      }
    }
    const textEvents = ['focusin', 'focusout', 'input', 'change']
    for (const type of textEvents) win.document.addEventListener(type, onText, true)
    const releaseFocus = installTextFocus(
      win,
      element => textFieldAt(element) === element && !element.closest(`[${OWN_UI}]`),
      field => openKeyboard(field),
    )
    // A page that was opened by a script could close its tab, and the session with it.
    const { close } = win
    if (!target.frame) {
      win.close = () => {
        if (primary !== target || target.closed || isLast(target)) {
          report('last-scene-close-ignored', 'The page that hosts the session cannot close itself now')
        } else closeWindow(target)
      }
    }
    target.unhook = () => {
      if (!target.frame) win.close = close
      releaseFocus()
      for (const type of textEvents) win.document.removeEventListener(type, onText, true)
      releaseCapture()
      releaseNavigation()
    }
    offerDepths(win, target)
    getRegistry(win).sceneDefaults = defaults
    setSessionBridge(win, bridge)
  }

  function detachDocument(target: SceneWindow) {
    const { dom, win } = target
    if (!dom) return
    if ((textInput ?? keyboard.editor)?.field.ownerDocument === win.document) closeKeyboard()
    for (const input of inputs) {
      if (input.pointer.scene === dom) input.pointer.leave()
      if (input.layerHit?.scene === dom) input.layerHit = null
    }
    target.unhook?.()
    target.pump?.restore()
    setSessionBridge(win, null)
    withdrawDepths(win)
    dom.dispose()
    target.dom = null
  }

  function createWindow(win: Window, name: string, frame: HTMLIFrameElement | null): SceneWindow {
    const holder = new Group()
    const chrome = new Group()
    const bar = new Mesh(barGeometry, chromeMaterial())
    const button = new Mesh(buttonGeometry, chromeMaterial(icons.close))
    const room = mixedReality ? new Mesh(buttonGeometry, chromeMaterial(icons.room)) : null
    bar.userData.action = 'move'
    button.userData.action = 'close'
    chrome.add(bar, button)
    const browse = {
      back: new Mesh(buttonGeometry, chromeMaterial(icons.back)),
      forward: new Mesh(buttonGeometry, chromeMaterial(icons.forward)),
      reload: new Mesh(buttonGeometry, chromeMaterial(icons.reload)),
    }
    for (const [action, mesh] of Object.entries(browse)) {
      mesh.userData.action = action
      chrome.add(mesh)
    }
    const scrollbar = {
      track: new Mesh(createLineGeometry(), chromeMaterial()),
      thumb: new Mesh(createLineGeometry(), chromeMaterial()),
    }
    for (const mesh of Object.values(scrollbar)) {
      mesh.userData.action = 'scroll'
      mesh.visible = false
      chrome.add(mesh)
    }
    const corner = new Mesh(cornerGeometry, chromeMaterial())
    corner.userData.action = 'resize'
    corner.visible = false
    const outline = createOutline()
    chrome.add(corner, outline)
    if (room) {
      room.userData.action = 'surroundings'
      chrome.add(room)
    }
    holder.add(chrome)
    holder.visible = false
    world.add(holder)
    const created: SceneWindow = {
      holder, chrome, bar, button, room, browse, scrollbar, corner, outline, preview: null,
      limits: { min: [...MIN_WINDOW_SIZE], max: [MAX_WINDOW_SIZE, MAX_WINDOW_SIZE] }, anchor: null,
      extent: { max: 0, readAt: -Infinity }, origin: null, ahead: null, dom: null, win, name, frame,
      depth: 0, placed: false, closed: false, scale: 1, unhook: null, pump: null,
    }
    windows.push(created)
    return created
  }

  function disposeChrome(target: SceneWindow) {
    const { scrollbar: { track, thumb }, outline } = target
    for (const mesh of [...chromeOf(target), outline]) (mesh.material as Material).dispose()
    for (const mesh of [track, thumb, outline]) mesh.geometry.dispose()
  }

  function destroyWindow(target: SceneWindow) {
    const index = windows.indexOf(target)
    if (index < 0) return
    detachDocument(target)
    windows.splice(index, 1)
    for (const input of inputs) {
      if (input.grab?.window === target) input.grab = null
      if (input.slide?.window === target) input.slide = null
      if (input.resize?.window === target) input.resize = null
    }
    if (pairGrab?.window === target) pairGrab = null
    target.holder.removeFromParent()
    disposeChrome(target)
    target.frame?.remove()
    if (target === primary && target !== mainScene && !disposed) {
      // A page that replaced the first one is gone: show the first one again.
      primary = mainScene
      mainScene.holder.position.copy(target.holder.position)
      mainScene.holder.quaternion.copy(target.holder.quaternion)
      mainScene.placed = true
      log('back to the first page')
    }
  }

  /** The scenes a visitor can see or will see; a replaced page is not one. */
  const openWindows = () =>
    windows.filter(w => !w.closed && (w !== mainScene || primary === mainScene))
  const isLast = (target: SceneWindow) => openWindows().every(w => w === target)

  /** As in WebSpatial, every scene closes alone, the first one too. */
  function closeWindow(target: SceneWindow) {
    if (isLast(target)) {
      log('exit pressed')
      // Not from within the input event, which belongs to a frame of the session.
      setTimeout(() => void session.end().catch(() => {}), 0)
      return
    }
    log('scene closed')
    if (target !== primary) {
      destroyWindow(target)
      return
    }
    // The page of the browser tab cannot be unloaded: it hosts the other scenes.
    target.closed = true
    target.holder.visible = false
    if ((textInput ?? keyboard.editor)?.field.ownerDocument === target.win.document) closeKeyboard()
    for (const input of inputs) if (input.pointer.scene === target.dom) input.pointer.leave()
    updateActiveStates()
  }

  /** The history of one page; not every browser tells. */
  const historyOf = ({ win }: SceneWindow) => (win as unknown as { navigation?: {
    canGoBack: boolean; canGoForward: boolean
    currentEntry: { index: number } | null
    entries(): { sameDocument: boolean }[]
    back(): Traversal; forward(): Traversal
  } }).navigation
  type Traversal = { committed?: Promise<unknown>; finished?: Promise<unknown> }

  /** Whether a step in the history of the page itself is possible. */
  function canStep(target: SceneWindow, by: -1 | 1): boolean {
    const history = historyOf(target)
    if (!history?.currentEntry || !(by < 0 ? history.canGoBack : history.canGoForward)) return false
    // Leaving the document of the browser tab would end the session.
    return target.frame !== null || history.entries()[history.currentEntry.index + by]?.sameDocument === true
  }
  const canBrowse = (target: SceneWindow, action: ChromeAction) =>
    action === 'back' ? canStep(target, -1) || target.origin !== null
      : action === 'forward' ? canStep(target, 1) || target.ahead !== null : true

  function browse(target: SceneWindow, action: ChromeAction) {
    if (!canBrowse(target, action)) return
    log(action)
    closeKeyboard()
    if (action === 'reload') {
      if (target.frame) target.win.location.reload()
      else openScene(target.win, target.win.location.href, '', target)
      return
    }
    const by = action === 'back' ? -1 : 1
    if (canStep(target, by)) {
      const { committed, finished } = historyOf(target)![action as 'back' | 'forward']()
      // Pages may refuse; that is theirs to decide.
      for (const step of [committed, finished]) step?.catch(() => {})
    } else if (by < 0) {
      const { origin } = target
      origin!.ahead = target.win.location.href
      destroyWindow(target)
    } else {
      const url = new URL(target.ahead!)
      target.ahead = null
      navigate(target, url)
    }
  }

  /** `xrInnerDepth` and the like, which exist only where a page is shown in space. */
  function offerDepths(win: Window, target: SceneWindow) {
    try {
      const { HTMLElement } = win as unknown as typeof globalThis
      const define = (on: object, name: string, get: (this: any) => number | undefined) =>
        Object.defineProperty(on, name, { get, configurable: true })
      define(win, 'xrInnerDepth', () => target.depth)
      define(win, 'xrOuterDepth', () => target.depth)
      const read = (element: HTMLElement, name: string) =>
        Number.parseFloat(win.getComputedStyle(element).getPropertyValue(name)) || 0
      // Only of elements marked as spatial.
      define(HTMLElement.prototype, 'xrOffsetBack', function (this: HTMLElement) {
        return getRegistry(win).elements.has(this) ? read(this, '--xr-back') : undefined
      })
      define(HTMLElement.prototype, 'xrClientDepth', function (this: HTMLElement) {
        const meta = getRegistry(win).elements.get(this)
        if (!meta) return undefined
        const depth = read(this, '--xr-depth')
        return depth || (/model|reality/.test(meta.kind) ? Math.min(this.offsetWidth, this.offsetHeight) : 0)
      })
    } catch {
      // A page still on its way; it is offered them again when it is loaded.
    }
  }

  function withdrawDepths(win: Window) {
    const { HTMLElement } = win as unknown as typeof globalThis
    for (const name of ['xrInnerDepth', 'xrOuterDepth']) delete (win as unknown as Record<string, unknown>)[name]
    for (const name of ['xrOffsetBack', 'xrClientDepth']) {
      delete (HTMLElement?.prototype as unknown as Record<string, unknown> | undefined)?.[name]
    }
  }

  /** From the manifest of the first page; its scenes belong to the same app. */
  let defaults: SceneDefaults = {}

  function sceneSize(config: SceneConfig | undefined) {
    const volume = config?.type === 'volume'
    const range = (config?.resizability ?? {}) as Record<string, unknown>
    const limit = (name: string, usual: number) => Math.min(MAX_WINDOW_SIZE, parseSize(range[name], usual, false))
    const fallback = volume ? [0.94 * POINTS_PER_METER, 0.94 * POINTS_PER_METER] : [1280, 720]
    return {
      width: Math.round(parseSize(config?.defaultSize?.width, fallback[0]!, volume)),
      height: Math.round(parseSize(config?.defaultSize?.height, fallback[1]!, volume)),
      depth: volume ? parseSize(config?.defaultSize?.depth, fallback[0]!, true) : 0,
      limits: {
        min: [limit('minWidth', MIN_WINDOW_SIZE[0]), limit('minHeight', MIN_WINDOW_SIZE[1])] as [number, number],
        max: [limit('maxWidth', MAX_WINDOW_SIZE), limit('maxHeight', MAX_WINDOW_SIZE)] as [number, number],
      },
    }
  }

  /** Pages of other sites cannot be read, so they open in the browser instead. */
  function askToLeave(from: Window, url: URL) {
    if (!/^https?:$/.test(url.protocol)) return
    const { holder } = windows.find(({ win }) => win === from) ?? primary
    closeKeyboard()
    notice.show(url, head, holder.position)
    log('asked about leaving for another site')
  }

  /** Opens a same-origin page as an additional, independently running scene. */
  function openScene(
    opener: Window, url: string, name: string, replaces?: SceneWindow,
  ): Window | null {
    const address = new URL(url || 'about:blank', opener.document.baseURI)
    if (address.protocol !== 'about:' && address.origin !== mainWindow.location.origin) {
      report('cross-origin-scene-unsupported', `Browsers do not let a page read ${address.origin}; it cannot be shown as a spatial scene`)
      askToLeave(opener, address)
      return null
    }
    const named = name && name !== '_blank' ? windows.find(w => w.name === name) : undefined
    if (named?.frame) {
      if (url) named.frame.contentWindow!.location.assign(address.href)
      return named.frame.contentWindow
    }
    if (!replaces && windows.length >= MAX_SCENES) {
      report('scene-limit', `At most ${MAX_SCENES} scenes can be open`)
      return null
    }
    const { width, height, depth, limits } = replaces
      ? { ...viewportSize(mainWindow), depth: replaces.depth, limits: replaces.limits }
      : sceneSize(getRegistry(opener).sceneConfigs.get(name) ?? getRegistry(opener).sceneDefaults.window)
    const doc = mainWindow.document
    const frame = doc.createElement('iframe')
    frame.setAttribute(SCENE_FRAME_ATTRIBUTE, name)
    frame.setAttribute(OWN_UI, '')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    // It must have a layout box inside the viewport or browsers throttle it.
    frame.style.cssText =
      `position:fixed;left:0;top:0;width:${width}px;height:${height}px;` +
      'max-width:none;max-height:none;border:0;opacity:0;pointer-events:none;z-index:-2147483648'
    frame.src = address.href
    doc.body.append(frame)
    const child = frame.contentWindow!
    const target = createWindow(child, name === '_blank' ? '' : name, frame)
    target.depth = depth
    target.limits = limits
    // A same-origin first navigation keeps this Window object, so the page sees
    // both from its first script on.
    const prepare = (win: Window) => {
      offerDepths(win, target)
      try {
        Object.defineProperty(win, 'opener', { value: opener, configurable: true, writable: true })
        win.close = () => {
          // WebSpatial: the last scene can only be closed by the visitor.
          if (primary.closed && isLast(target)) {
            report('last-scene-close-ignored', 'The last scene cannot close itself')
          } else destroyWindow(target)
        }
      } catch {
        // Not essential for showing the page.
      }
    }
    prepare(child)
    frame.addEventListener('load', () => {
      if (disposed || !windows.includes(target)) return
      const win = frame.contentWindow
      if (!frame.contentDocument || !win || win.location.href === 'chrome-error://chromewebdata/') {
        report('scene-load-blocked', `${address.href} could not be opened as a scene (framing may be forbidden by the site)`)
        destroyWindow(target)
        return
      }
      prepare(win)
      attachDocument(target, win)
    })
    if (replaces) {
      target.holder.position.copy(replaces.holder.position)
      target.holder.quaternion.copy(replaces.holder.quaternion)
      target.placed = true
      for (const input of inputs) input.pointer.leave()
      primary = target
    }
    return child
  }

  /** Leaving the page would end the session, so the new page opens in place. */
  function navigate(target: SceneWindow, url: URL): boolean {
    if (url.origin !== mainWindow.location.origin) {
      report('cross-origin-scene-unsupported', `Navigation to ${url.origin} is not possible inside the spatial scene`)
      askToLeave(target.win, url)
      return true
    }
    if (target.frame) return false // An iframe can navigate on its own.
    openScene(target.win, url.href, '', target)
    primary.origin = target
    target.ahead = null
    return true
  }

  /** The viewer's position and heading, without head tilt. */
  function viewerFrame() {
    const forward = new Vector3(0, 0, -1).applyQuaternion(headRotation)
    return new Matrix4()
      .makeRotationY(Math.atan2(-forward.x, -forward.z))
      .setPosition(head)
  }

  function placementKey({ name, win }: SceneWindow) {
    return `spatial-compat:placement:${name || new URL(win.location.href).pathname}`
  }

  function savePlacement(target: SceneWindow) {
    if (options.rememberPlacement === false) return
    const p = target.holder.position.clone().applyMatrix4(viewerFrame().invert())
    try {
      mainWindow.localStorage.setItem(placementKey(target), JSON.stringify([...p.toArray(), target.scale]))
    } catch {
      // Storage may be full or blocked; the placement then lasts for the session.
    }
  }

  const clampScale = (value: number) =>
    Math.min(MAX_WINDOW_SCALE, Math.max(MIN_WINDOW_SCALE, value))

  function savedPlacement(target: SceneWindow): Vector3 | null {
    if (options.rememberPlacement === false) return null
    try {
      const saved: unknown = JSON.parse(mainWindow.localStorage.getItem(placementKey(target)) ?? 'null')
      if (!Array.isArray(saved) || saved.length < 3 || !saved.every(Number.isFinite)) return null
      const p = new Vector3().fromArray(saved as number[])
      if (p.length() >= 8) return null
      const size: unknown = saved[3]
      if (typeof size === 'number') target.scale = clampScale(size)
      return p.applyMatrix4(viewerFrame())
    } catch {
      return null
    }
  }

  function place(target: SceneWindow) {
    target.anchor = null
    const saved = savedPlacement(target)
    if (saved) {
      target.holder.position.copy(saved)
      faceUser(target)
      target.placed = true
      return
    }
    const order = windows.filter(w => w.holder.visible || w === target).indexOf(target)
    const forward = new Vector3(0, 0, -1).applyQuaternion(headRotation).setY(0)
    if (forward.lengthSq() < 1e-4) forward.set(0, 0, -1)
    forward.normalize()
    // Additional scenes open within view and arm's reach, in front of the first
    // one: alternately to the right and left.
    const side = order <= 0 ? 0 : (0.42 + Math.floor((order - 1) / 2) * 0.5) * (order % 2 ? -1 : 1)
    forward.applyAxisAngle(new Vector3(0, 1, 0), side)
    target.holder.position.copy(head).addScaledVector(
      forward,
      // The middle of a volume is as far away as a window.
      (side ? distance * 0.72 : distance) + (target.depth / 2) * unit,
    )
    target.holder.position.y = Math.max(0.6, head.y - 0.1)
    faceUser(target)
    target.placed = true
  }

  function faceUser(target: SceneWindow) {
    const { position } = target.holder
    target.holder.rotation.set(0, Math.atan2(head.x - position.x, head.z - position.z), 0)
  }

  function layout(target: SceneWindow) {
    const { dom, holder, chrome, bar, button, room, browse } = target
    if (!dom || dom.captures === 0) return
    if (target === primary && options.background === undefined) {
      // A window with a background of its own is easiest to read in a dark room.
      const windowless = dom.viewFor(null)?.layer.material !== 'none'
      const light = dom.darkText && windowless
      surroundings.set(light ? LIGHT_SURROUNDINGS : DARK_SURROUNDINGS)
      sky.material.color.copy(surroundings)
      for (const { material } of windows.flatMap(chromeOf)) {
        ;(material as MeshBasicMaterial).color.set(light && !roomVisible ? 0x3d4854 : 0x9aa7ba)
      }
    }
    if (!target.placed) place(target)
    // A replaced page stays until the new one has something to show.
    holder.visible = !target.closed &&
      (target !== mainScene || primary === mainScene || !primary.dom?.captures)
    const size = unit * target.scale
    const { anchor, corner, outline } = target
    if (anchor) {
      holder.position.set((dom.width - anchor.width) / 2, (anchor.height - dom.height) / 2, 0)
        .multiplyScalar(size).applyQuaternion(holder.quaternion).add(anchor.position)
    }
    const { innerWidth, innerHeight } = target.win
    if (target.preview?.until) {
      const { width, height, until } = target.preview
      const page = viewportSize(target.win)
      const done = innerWidth === width && innerHeight === height &&
        dom.width === page.width && dom.height === page.height
      if (done || performance.now() > until) {
        target.preview = null
        savePlacement(target)
      }
    }
    // The frame follows the hand; the page follows when it is let go.
    const { width, height } = target.preview ?? dom
    corner.visible = canResize(target)
    corner.position.set((width / 2) * size - CORNER_INSET, 0.045 + CORNER_INSET, 0)
    outline.visible = target.preview !== null
    if (outline.visible) {
      const { uniforms } = outline.material as ShaderMaterial
      uniforms.size!.value.set(width * size, height * size)
      uniforms.color!.value.copy((corner.material as MeshBasicMaterial).color)
      outline.position.set(0, 0.045 + (height / 2) * size, 0)
    }
    dom.root.scale.set(size, -size, size)
    dom.root.position.set((-dom.width / 2) * size, (dom.height / 2) * size, 0)
    // Its upper left corner stays that of the page.
    chrome.position.set(((width - dom.width) / 2) * size, (dom.height / 2 - height) * size - 0.045, 0.01)
    bar.position.x = -0.015
    button.position.x = 0.13
    const top = height * size + 0.09
    const left = (-width / 2) * size + 0.03
    browse.back.position.set(left, top, 0)
    browse.forward.position.set(left + 0.058, top, 0)
    browse.reload.position.set(left + 0.116, top, 0)
    if (room) {
      room.position.x = -0.16
      room.visible = target === (primary.closed ? openWindows()[0] : primary)
      ;(room.material as MeshBasicMaterial).map = roomVisible ? icons.virtual : icons.room
    }
  }

  /** Length of the thumb, as a part of the track. */
  const thumbShare = ({ dom, extent }: SceneWindow) =>
    Math.max(0.08, dom!.height / (dom!.height + extent.max))

  function showScrollbar(target: SceneWindow, now: number) {
    const { dom, win, extent, scrollbar: { track, thumb } } = target
    if (!dom || dom.captures === 0) return
    if (now - extent.readAt > 250) {
      extent.max = pageScroll(win).maxY
      extent.readAt = now
    }
    track.visible = thumb.visible = extent.max > 1 && !target.preview
    if (!track.visible) return
    const size = unit * target.scale
    // It ends before the corner begins.
    const below = CORNER_INSET + (canResize(target) ? CORNER_GAP : 0)
    const length = Math.max(0.05, dom.height * size - CORNER_INSET - below)
    const share = thumbShare(target)
    const progress = Math.min(1, Math.max(0, win.scrollY / extent.max))
    track.position.set((dom.width / 2) * size + LINE_OFFSET, 0.045 + below + length / 2, 0)
    setLineLength(track, length)
    thumb.position.copy(track.position)
    thumb.position.y += length * (1 - share) * (0.5 - progress)
    thumb.position.z = 0.001
    setLineLength(thumb, length * share)
  }

  /** Where a ray meets the plane of a scrollbar: 0 at its top, 1 at its bottom. */
  function alongScrollbar(input: Input, { scrollbar: { track } }: SceneWindow): number | null {
    chromeRay.copy(input.ray).applyMatrix4(inverse.copy(track.matrixWorld).invert())
    const t = -chromeRay.origin.z / chromeRay.direction.z
    return t > 0 && Number.isFinite(t) ? 0.5 - (chromeRay.origin.y + chromeRay.direction.y * t) : null
  }

  function startSlide(input: Input, target: SceneWindow) {
    const at = alongScrollbar(input, target)
    if (at === null || !target.dom || target.extent.max <= 0) return
    const share = thumbShare(target)
    const middle = share / 2 + (1 - share) * Math.min(1, target.win.scrollY / target.extent.max)
    // Beside the thumb, the page jumps there, and can be dragged on.
    input.slide = { window: target, offset: Math.abs(at - middle) <= share / 2 ? middle - at : 0 }
    updateSlide(input)
  }

  function updateSlide(input: Input) {
    const { window: target, offset } = input.slide!
    const at = alongScrollbar(input, target)
    if (at === null || !target.dom) return
    const share = thumbShare(target)
    const progress = Math.min(1, Math.max(0, (at + offset - share / 2) / (1 - share)))
    target.dom.scrollPage(progress * target.extent.max)
  }

  /** The page of the browser tab has the size of the tab; volumes have the one they were given. */
  const canResize = ({ frame, depth }: SceneWindow) => frame !== null && depth === 0

  /** Where a ray meets the plane of a window, in metres from its middle. */
  function onPlane(input: Input, { holder }: SceneWindow) {
    chromeRay.copy(input.ray).applyMatrix4(inverse.copy(holder.matrixWorld).invert())
    const t = -chromeRay.origin.z / chromeRay.direction.z
    return t > 0 && Number.isFinite(t) ? chromeRay.at(t, new Vector3()) : null
  }

  function startResize(input: Input, target: SceneWindow) {
    const at = onPlane(input, target)
    if (!at || !target.dom || !canResize(target)) return
    const { dom, holder } = target
    target.anchor = { position: holder.position.clone(), width: dom.width, height: dom.height }
    const { width, height } = target.preview ?? dom
    const size = unit * target.scale
    // From the upper left corner, which stays when the page gets its size.
    input.resize = {
      window: target, x: at.x + (dom.width / 2) * size, y: (dom.height / 2) * size - at.y, width, height,
    }
    target.preview = { width, height, until: null }
  }

  function updateResize(input: Input) {
    const { resize } = input
    if (!resize) return
    const { window: target } = resize
    const { dom, limits } = target
    const at = onPlane(input, target)
    if (!dom || !at) return
    const size = unit * target.scale
    const moved = [
      at.x + (dom.width / 2) * size - resize.x, (dom.height / 2) * size - at.y - resize.y,
    ]
    const [width, height] = [resize.width, resize.height].map((before, i) =>
      Math.round(Math.min(limits.max[i]!, Math.max(limits.min[i]!, before + moved[i]! / size)))) as [number, number]
    target.preview = { width, height, until: null }
  }

  function endResize(input: Input) {
    if (!input.resize) return
    updateResize(input)
    const { window: target } = input.resize
    input.resize = null
    const { dom, frame, preview } = target
    if (!dom || !frame || !preview) return
    preview.until = performance.now() + RESIZE_PATIENCE
    frame.style.width = `${preview.width}px`
    frame.style.height = `${preview.height}px`
    dom.resized()
  }

  const mainScene = createWindow(mainWindow, '', null)
  /** The scene standing for the browser tab; a followed link replaces it. */
  let primary = mainScene

  // --- Input --------------------------------------------------------------

  function dispatch(
    target: GestureTarget, name: SpatialEventName, detail: object, fields: object = {},
  ) {
    const realm = target.window.win as unknown as typeof globalThis
    const type = name.slice(2).toLowerCase()
    for (const { events, currentTarget } of target.receivers) {
      const handler = events[name]
      if (!handler) continue
      const event = new realm.CustomEvent(type, { detail })
      const values: Record<string, unknown> = { ...fields, target: target.target, currentTarget }
      for (const [key, value] of Object.entries(values)) {
        Object.defineProperty(event, key, { value, configurable: true })
      }
      try {
        handler(event)
      } catch (error) {
        realm.reportError(error)
      }
    }
  }

  const windowOf = (dom: DomScene) => windows.find(w => w.dom === dom)!

  function gestureTarget(input: Input): GestureTarget | null {
    const { entityHit, layerHit } = input
    if (entityHit) {
      const receivers: GestureTarget['receivers'] = []
      let options: SpatialEventOptions | undefined
      for (let node: EntityNode | null = entityHit.node; node; node = node.parent) {
        receivers.push({ events: node.events, currentTarget: node.ref })
        options ??= node.options
      }
      const { layer } = entityHit.view
      if (layer.meta) receivers.push({ events: layer.meta.events, currentTarget: layer.element })
      const object = entityHit.node.object as Object3D
      return {
        receivers, target: entityHit.node.ref, owner: entityHit.node,
        options: options ?? layer.meta?.options,
        parentSpace: object.parent!, localSpace: object, window: windowOf(entityHit.scene),
      }
    }
    if (!layerHit) return null
    const { scene, view } = layerHit
    for (let layer = view.layer; layer.element; layer = layer.parent!) {
      const { meta, element } = layer
      if (meta && Object.keys(meta.events).length > 0) {
        const group = scene.viewFor(element)!.group
        return {
          receivers: [{ events: meta.events, currentTarget: element }], target: element,
          owner: element, options: meta.options,
          parentSpace: group.parent!, localSpace: group, window: windowOf(scene),
        }
      }
    }
    return null
  }

  function locate(target: GestureTarget, point: Vector3) {
    const local = plain(target.localSpace.worldToLocal(point.clone()))
    const global = plain(target.window.dom!.root.worldToLocal(point.clone()))
    return {
      local, global,
      fields: {
        offsetX: local.x, offsetY: local.y, offsetZ: local.z,
        clientX: global.x, clientY: global.y, clientZ: global.z,
      },
    }
  }

  const pointAt = (input: Input, along: number) => input.ray.at(along, new Vector3())
  const handles = (target: GestureTarget | null, ...names: SpatialEventName[]) =>
    target !== null &&
    target.receivers.some(({ events }) => names.some(name => events[name]))

  /** A direction in the target's parent space, optionally constrained to an axis. */
  function pairVector(target: GestureTarget, world: Vector3) {
    const inverse = target.parentSpace.matrixWorld.clone().invert()
    const v = world.clone().transformDirection(inverse)
    const c = target.options?.constrainedToAxis
    const axis = c
      ? Array.isArray(c)
        ? new Vector3(c[0], c[1], c[2])
        : new Vector3((c as Vec3).x, (c as Vec3).y, (c as Vec3).z)
      : new Vector3()
    if (axis.lengthSq() > 0) v.projectOnPlane(axis)
    return v.lengthSq() > 1e-8 ? v.normalize() : null
  }

  const between = ([a, b]: [Input, Input]) =>
    b.controller.getWorldPosition(new Vector3())
      .sub(a.controller.getWorldPosition(new Vector3()))

  function endDrag(input: Input) {
    const { gesture } = input
    if (gesture?.dragging && gesture.target) dispatch(gesture.target, 'onSpatialDragEnd', {})
    if (gesture) gesture.dragging = false
  }

  function endPair() {
    if (!pair) return
    const { target } = pair
    pair = null
    dispatch(target, 'onSpatialRotateEnd', {})
    dispatch(target, 'onSpatialMagnifyEnd', {})
  }

  function startGrab(input: Input, target: SceneWindow) {
    // It is carried from where it is now.
    target.anchor = null
    for (const other of inputs) {
      if (other.resize?.window !== target) continue
      other.resize = null
      target.preview = null
    }
    const along = input.ray.origin.distanceTo(target.holder.position)
    input.grab = {
      window: target, distance: along,
      offset: target.holder.position.clone().sub(pointAt(input, along)),
    }
  }

  function endGrab(input: Input) {
    if (!input.grab) return
    savePlacement(input.grab.window)
    input.grab = null
    if (pairGrab?.inputs.includes(input)) {
      const other = pairGrab.inputs.find(i => i !== input)!
      pairGrab = null
      // The remaining hand carries on from where the window is now.
      if (other.grab) startGrab(other, other.grab.window)
    }
  }

  function grab(input: Input, target: SceneWindow) {
    startGrab(input, target)
    const other = inputs.find(i => i !== input)!
    if (other.grab?.window !== target) return
    const hands: [Input, Input] = [other, input]
    pairGrab = {
      window: target, inputs: hands, span: between(hands).length(), scale: target.scale,
      middle: middleOf(hands), position: target.holder.position.clone(),
    }
  }

  function carryKeyboard(input: Input) {
    keyboard.release(handOf(input))
    input.typing = false
    const { position } = keyboard.group
    const along = input.ray.origin.distanceTo(position)
    for (const other of inputs) endCarry(other)
    input.carry = { distance: along, offset: position.clone().sub(pointAt(input, along)) }
  }

  function endCarry(input: Input) {
    if (!input.carry) return
    input.carry = null
    const place = keyboard.keepPlace(head)
    if (options.rememberPlacement !== false) remember(mainWindow, 'keyboard', place)
  }

  const middleOf = ([a, b]: [Input, Input]) =>
    a.controller.getWorldPosition(new Vector3())
      .add(b.controller.getWorldPosition(new Vector3()))
      .multiplyScalar(0.5)

  /** Two hands resize a window and carry it with them. */
  function updatePairGrab() {
    if (!pairGrab) return
    const { window: target, inputs: hands, span, scale: from, middle, position } = pairGrab
    if (span > 0.02) target.scale = clampScale(from * (between(hands).length() / span))
    target.holder.position.copy(position).add(middleOf(hands).sub(middle))
    faceUser(target)
  }

  const handOf = (input: Input) => input.index as 0 | 1

  /** Lets go of everything without activating anything. */
  function release(input: Input) {
    if (pair?.inputs.includes(input)) endPair()
    endDrag(input)
    endGrab(input)
    endCarry(input)
    endResize(input)
    input.gesture = input.slide = null
    input.layerHit = input.entityHit = input.chromeHit = null
    input.setPressed(false)
    input.cursor.visible = input.line.visible = false
    input.pressing = input.typing = input.onKeyboard = input.onKeyboardBar = false
    keyboard.release(handOf(input))
    input.pointer.leave()
  }

  function onSelectStart(input: Input) {
    if (!interactive()) {
      log('press ignored: system UI in front')
      return
    }
    updateRay(input)
    pick(input)
    input.setPressed(true)
    input.pressing = true
    if (input.notice) return
    if (input.onKeyboard) {
      input.typing = true
      keyboard.press(handOf(input))
      tick(input)
      return
    }
    if (input.onKeyboardBar) {
      carryKeyboard(input)
      return
    }
    // A press anywhere else ends typing; in the field it moves the text cursor.
    const { target: pressed } = input.pointer
    if (!input.layerHit || !pressed || !keyboard.editor?.field.contains(pressed)) closeKeyboard()
    if (input.chromeHit) {
      const { window: target, action } = input.chromeHit
      if (action === 'move') grab(input, target)
      if (action === 'scroll') startSlide(input, target)
      if (action === 'resize') startResize(input, target)
      return
    }
    const target = gestureTarget(input)
    const other = inputs.find(i => i !== input)!
    const held = other.gesture?.target
    // Hands spread apart easily point past what the first one holds.
    if (
      held && (!target || target.owner === held.owner) &&
      handles(held, 'onSpatialRotate', 'onSpatialMagnify')
    ) {
      endDrag(other)
      other.pointer.cancel()
      input.gesture = {
        target: held, start: pointAt(input, distance), distance, dragging: false,
      }
      const inputPair: [Input, Input] = [other, input]
      pair = { target: held, inputs: inputPair, start: between(inputPair) }
      updateActiveStates()
      log('two-handed gesture')
      return
    }
    const hit = input.entityHit ?? input.layerHit
    if (!hit) return
    input.gesture = {
      target, start: hit.point.clone(), distance: hit.distance, dragging: false,
    }
    if (input.layerHit) input.pointer.down()
    updateActiveStates()
  }

  function onSelectEnd(input: Input, completed: boolean) {
    if (!input.pressing) return
    input.pressing = false
    input.setPressed(false)
    if (input.slide) {
      input.slide = null
      return
    }
    if (input.resize) {
      endResize(input)
      return
    }
    if (!interactive()) return
    if (input.carry) {
      endCarry(input)
      return
    }
    if (input.typing) {
      input.typing = false
      if (completed) keyboard.lift(handOf(input))
      else keyboard.release(handOf(input))
      return
    }
    const field = pair || input.gesture?.dragging ? null : input.pointer.pressedField
    if (completed && field && usesSystemKeyboard()) {
      openKeyboard(field, true)
      // The page's part of the press must not come between focus and keyboard.
      setTimeout(() => {
        if (disposed) return
        completePress(input)
        if (textInput?.field === field) textInput.announce()
      }, 0)
      return
    }
    completePress(input)
  }

  /** A key felt under the finger, where the controller can. */
  function tick({ source }: Input) {
    const actuator = (source?.gamepad as { hapticActuators?: { pulse?(value: number, ms: number): Promise<boolean> }[] } | undefined)
      ?.hapticActuators?.[0]
    void actuator?.pulse?.(0.25, 12)?.catch(() => {})
  }

  function completePress(input: Input) {
    if (input.notice && !input.gesture) {
      if (input.notice === 'none') return
      const { url } = notice
      notice.hide()
      if (input.notice === 'leave' && url) {
        outside = url.href
        setTimeout(() => void session.end().catch(() => {}), 0)
      }
      return
    }
    if (input.grab) {
      endGrab(input)
      return
    }
    if (input.chromeHit?.action === 'close' && !input.gesture) {
      closeWindow(input.chromeHit.window)
      return
    }
    if (input.chromeHit && /^(back|forward|reload)$/.test(input.chromeHit.action) && !input.gesture) {
      browse(input.chromeHit.window, input.chromeHit.action)
      return
    }
    if (input.chromeHit?.action === 'surroundings' && !input.gesture) {
      roomVisible = !roomVisible
      remember(mainWindow, 'surroundings', roomVisible ? 'room' : 'virtual')
      showSurroundings()
      return
    }
    const { gesture } = input
    if (!gesture) return
    const paired = pair?.inputs.includes(input) ?? false
    const { dragging, target, start } = gesture
    if (paired) {
      // The other hand would continue from an outdated position; it must regrip.
      for (const member of pair!.inputs) member.gesture = null
      endPair()
    }
    endDrag(input)
    input.gesture = null
    const still = pointAt(input, gesture.distance).distanceTo(start) < TAP_TOLERANCE
    if (target && still && !dragging && !paired && !input.pointer.panned) {
      const { local, global, fields } = locate(target, start)
      dispatch(target, 'onSpatialTap', { location3D: local, globalLocation3D: global }, fields)
    }
    input.pointer.up(!dragging && !paired)
    updateActiveStates()
  }

  function showSurroundings() {
    sky.visible = mixedReality && !roomVisible
    grid.visible = floor && !roomVisible
    for (const { source, hand, grip } of inputs) {
      // Real hands and controllers are visible in the room.
      hand.mesh.visible = !roomVisible && Boolean(source?.hand)
      grip.visible = !roomVisible && source !== null && !source.hand
    }
    log(roomVisible ? 'room shown' : 'virtual surroundings')
  }
  let floor = false

  function onSqueezeStart(input: Input) {
    if (!interactive() || input.slide || input.resize || input.notice) return
    if (input.onKeyboard || input.onKeyboardBar) {
      carryKeyboard(input)
      return
    }
    const hit = input.layerHit ?? input.entityHit
    const other = inputs.find(i => i !== input)!
    const target = hit ? windowOf(hit.scene) : input.chromeHit?.window ?? other.grab?.window
    if (target) grab(input, target)
  }

  function updateActiveStates() {
    for (const { dom } of windows) {
      if (!dom) continue
      const hover = new Set<Element>()
      const active = new Set<Element>()
      for (const { pointer } of inputs) {
        if (pointer.scene !== dom) continue
        for (let e = pointer.target; e; e = e.parentElement) {
          hover.add(e)
          if (pointer.isPressed) active.add(e)
        }
      }
      dom.setPointerStates({ hover, active })
    }
  }

  function updateRay(input: Input) {
    input.controller.updateWorldMatrix(true, false)
    input.ray.origin.setFromMatrixPosition(input.controller.matrixWorld)
    input.ray.direction.set(0, 0, -1).transformDirection(input.controller.matrixWorld)
  }

  const inverse = new Matrix4()
  const chromeRay = new Ray()
  const chromePoint = new Vector3()
  function pickChrome(input: Input) {
    let nearest: { window: SceneWindow; action: ChromeAction; distance: number } | null = null
    for (const target of windows) {
      if (!target.holder.visible) continue
      for (const mesh of chromeOf(target)) {
        if (!mesh.visible || mesh === target.scrollbar.thumb) continue
        const [halfWidth, halfHeight] = mesh === target.bar ? [0.115, 0.024]
          : mesh === target.scrollbar.track ? [0.019, 0.5]
            : mesh === target.corner ? [0.021, 0.021] : [0.028, 0.03]
        // Lines beside the page are held from outside, not from within the page.
        const aside = mesh === target.scrollbar.track ? 0.01 : mesh === target.corner ? 0.018 : 0
        const below = mesh === target.corner ? -0.018 : 0
        chromeRay.copy(input.ray).applyMatrix4(inverse.copy(mesh.matrixWorld).invert())
        const t = -chromeRay.origin.z / chromeRay.direction.z
        if (!(t > 0)) continue
        const x = chromeRay.origin.x + chromeRay.direction.x * t
        const y = chromeRay.origin.y + chromeRay.direction.y * t
        if (Math.abs(x - aside) > halfWidth || Math.abs(y - below) > halfHeight) continue
        // The scrollbar is scaled, so `t` is no length in the world.
        const along = chromePoint.set(x, y, 0).applyMatrix4(mesh.matrixWorld).distanceTo(input.ray.origin)
        if (!nearest || along < nearest.distance) {
          nearest = { window: target, action: mesh.userData.action as ChromeAction, distance: along }
        }
      }
    }
    return nearest
  }

  /** Finds what the ray points at and moves the DOM pointer there. */
  function pick(input: Input) {
    const asked = input.gesture || input.typing ? null : notice.hit(input.ray)
    input.notice = asked?.action ?? null
    if (asked) {
      input.chromeHit = input.entityHit = input.layerHit = null
      input.onKeyboard = input.onKeyboardBar = false
      if (input.pointer.move(null, null)) updateActiveStates()
      showPointer(input, asked.distance)
      return
    }
    const chrome = pickChrome(input)
    const entity = content.hit(input.ray)
    let layerHit: LayerHit | null = null
    let element: Element | null = null
    const hits = windows
      .filter(w => w.holder.visible)
      .flatMap(w => w.dom?.intersect(input.ray) ?? [])
      .sort((a, b) => a.distance - b.distance)
    for (const hit of hits) {
      element = hit.scene.elementAt(hit.view, hit.x, hit.y)
      if (element) {
        layerHit = hit
        break
      }
    }
    const layerDistance = layerHit?.distance ?? Infinity
    const entityDistance = entity?.distance ?? Infinity
    const key = keyboard.hit(input.ray)
    input.onKeyboard = key !== null && (input.typing || (!input.gesture &&
      key.distance < Math.min(layerDistance, entityDistance, chrome?.distance ?? Infinity)))
    keyboard.point(handOf(input), input.onKeyboard ? key!.at : null)
    const bar = input.onKeyboard || input.typing || input.gesture ? null : keyboard.hitBar(input.ray)
    input.onKeyboardBar = bar !== null &&
      bar < Math.min(layerDistance, entityDistance, chrome?.distance ?? Infinity)
    if (input.onKeyboard || input.typing || input.onKeyboardBar) {
      input.chromeHit = input.entityHit = input.layerHit = null
      if (input.pointer.move(null, null)) updateActiveStates()
      showPointer(input, input.onKeyboardBar ? bar : key?.distance ?? null)
      return
    }
    input.chromeHit = chrome && chrome.distance < Math.min(layerDistance, entityDistance) + 0.02
      ? chrome : null
    input.entityHit = !input.chromeHit && entityDistance <= layerDistance ? entity : null
    input.layerHit = !input.chromeHit && !input.entityHit ? layerHit : null
    const hoverChanged = input.pointer.move(input.layerHit, input.layerHit ? element : null)
    if (hoverChanged) updateActiveStates()

    const along = input.chromeHit ? chrome!.distance
      : input.entityHit ? entityDistance : input.layerHit ? layerDistance : null
    showPointer(input, along)
  }

  function showPointer(input: Input, along: number | null) {
    input.line.visible = true
    input.line.scale.z = along ?? 3
    input.cursor.visible = along !== null
    if (along !== null) {
      // Exactly there: in front of it, eyes beside the ray would see it elsewhere.
      input.cursor.position.copy(pointAt(input, along))
      input.cursor.quaternion.copy(headRotation)
      input.cursor.scale.setScalar(Math.max(0.5, along / 1.4))
    }
  }

  function updateGesture(input: Input) {
    const { gesture } = input
    if (!gesture?.target || pair) return
    const { target, start } = gesture
    if (!handles(target, 'onSpatialDragStart', 'onSpatialDrag', 'onSpatialDragEnd')) return
    const current = pointAt(input, gesture.distance)
    if (!gesture.dragging) {
      if (current.distanceTo(start) < DRAG_THRESHOLD) return
      gesture.dragging = true
      input.pointer.cancel()
      const { local, global, fields } = locate(target, start)
      dispatch(target, 'onSpatialDragStart', { startLocation3D: local, globalLocation3D: global }, fields)
    }
    const from = target.parentSpace.worldToLocal(start.clone())
    const t = plain(target.parentSpace.worldToLocal(current).sub(from))
    dispatch(target, 'onSpatialDrag', { translation3D: t }, {
      translationX: t.x, translationY: t.y, translationZ: t.z,
    })
  }

  function updatePair() {
    if (!pair) return
    const { target, start } = pair
    const now = between(pair.inputs)
    const from = pairVector(target, start)
    const to = pairVector(target, now)
    if (from && to) {
      const q = new Quaternion().setFromUnitVectors(from, to)
      const quaternion = { x: q.x, y: q.y, z: q.z, w: q.w }
      dispatch(target, 'onSpatialRotate', { quaternion }, { quaternion })
    }
    if (start.length() > 0.01) {
      const magnification = now.length() / start.length()
      dispatch(target, 'onSpatialMagnify', { magnification }, { magnification })
    }
  }

  function updateGrab(input: Input, stick: number, sideways: number, delta: number) {
    const grab = input.grab!
    const { window: held } = grab
    held.scale = clampScale(held.scale * (1 + sideways * delta))
    grab.distance = Math.min(6, Math.max(0.4, grab.distance - stick * delta * 1.5))
    grab.window.holder.position.copy(pointAt(input, grab.distance)).add(grab.offset)
    faceUser(grab.window)
  }

  const unlisten: Array<() => void> = []
  for (const input of inputs) {
    const { controller } = input
    const listen = (type: string, listener: (event: any) => void) => {
      controller.addEventListener(type as 'select', listener)
      unlisten.push(() => controller.removeEventListener(type as 'select', listener))
    }
    listen('connected', event => {
      const source = event.data as XRInputSource
      input.source = source
      input.hand.mesh.visible = !roomVisible && Boolean(source.hand)
      input.grip.visible = !roomVisible && !source.hand
      log(`input ${input.index}: ${source.hand ? 'hand' : 'controller'}`)
    })
    listen('disconnected', () => {
      release(input)
      input.source = null
      input.hand.mesh.visible = input.grip.visible = false
      updateActiveStates()
    })
    listen('selectstart', () => onSelectStart(input))
    // `select` comes first when a press was completed. The headset's keyboard only
    // works when it is opened from there; `selectend` alone means a cancelled press.
    listen('select', () => onSelectEnd(input, true))
    listen('selectend', () => onSelectEnd(input, false))
    listen('squeezestart', () => onSqueezeStart(input))
    listen('squeezeend', () => {
      endCarry(input)
      endGrab(input)
    })
  }

  // --- Frame loop ---------------------------------------------------------

  const visibilityListener = () => {
    if (disposed) return
    const state = session.visibilityState ?? null
    log(`session ${state}`)
    if (state === 'visible') resumeAt = performance.now() + RESUME_DELAY
    else {
      // The page keeps its focus: the system keyboard types into it.
      for (const input of inputs) release(input)
      updateActiveStates()
    }
    textInput?.setShown(state === 'visible-blurred')
    onVisibilityChange(state)
  }
  session.addEventListener('visibilitychange', visibilityListener)
  // Whether the page has focus decides if the headset's keyboard can type into it.
  const pageFocusListener = ({ type }: Event) => log(`page ${type}`)
  mainWindow.addEventListener('focus', pageFocusListener)
  mainWindow.addEventListener('blur', pageFocusListener)

  const seen = new WeakMap<DomScene, number>()
  let previousTime = 0
  let mirrored = false
  let nextFacts = 0
  let tracked = false
  let recenter = false
  /** The page may have a spatial version of itself, which it chooses while loading. */
  let reopen = options.page === 'reopen' ||
    (options.page !== 'live' && getRegistry(mainWindow).toldFlat)

  let steadyFrames = 0
  let viewportFixed = false
  let requestedViewport = 1

  function applyQuality() {
    renderer.xr.setFoveation(foveation())
    for (const { dom } of windows) dom?.setPixelRatio(pixelRatio())
    log(`quality: gpu ${quality.levels.gpu}, page ${quality.levels.page}`)
    saveQuality()
  }

  function saveQuality() {
    remember(mainWindow, 'quality', { ...quality.levels, fixedViewport: viewportFixed })
  }

  /** Rendered size of one eye. */
  const eyeViewport = () => {
    const { viewport } = (renderer.xr.getCamera().cameras[0] ?? {}) as { viewport?: { z: number; w: number } }
    return viewport ? [Math.round(viewport.z), Math.round(viewport.w)] as [number, number] : null
  }
  let fullWidth = 0

  /** Sizes chosen here are used from the next frame on. */
  function scaleViewports(pose: XRViewerPose) {
    const wanted = viewportScale()
    const width = eyeViewport()?.[0] ?? 0
    if (requestedViewport === 1) fullWidth = Math.max(fullWidth, width)
    else if (steadyFrames > 30) viewportFixed = width >= fullWidth * 0.98
    if (fullWidth === 0) return
    steadyFrames = wanted === requestedViewport ? steadyFrames + 1 : 0
    requestedViewport = wanted
    for (const view of pose.views) {
      ;(view as { requestViewportScale?(scale: number): void }).requestViewportScale?.(wanted)
    }
  }

  function onFrame(time: number, frame?: XRFrame) {
    // Drawing outside a frame of the session would end up in one of its eyes.
    if (disposed || !frame) return
    const interval = time - previousTime
    const delta = Math.min(0.1, interval / 1000)
    // Pauses of a second belong to system menus, not to rendering.
    if (previousTime > 0 && interval < 1000 && session.visibilityState !== 'hidden') {
      frames.count += 1
      frames.total += interval
      frames.worst = Math.max(frames.worst, interval)
      if (interval > 25) frames.slow += 1
      const mirroring = windows.some(({ dom }) => dom?.isBusy || (dom && dom.captures !== seen.get(dom)))
      if (session.visibilityState === 'visible' || session.visibilityState === undefined) {
        const rate = facts.targetFrameRate || CALM_FRAME_RATE
        if (quality.frame(time, interval, 1000 / rate, mirroring || mirrored)) applyQuality()
      }
      mirrored = mirroring
    }
    previousTime = time
    if (time >= nextFacts) {
      nextFacts = time + 1000
      readFacts()
    }
    const space = renderer.xr.getReferenceSpace()
    const pose = space && frame?.getViewerPose(space)
    if (pose) {
      const { position, orientation } = pose.transform
      head.set(position.x, position.y, position.z)
      headRotation.set(orientation.x, orientation.y, orientation.z, orientation.w)
      tracked = true
      scaleViewports(pose)
    }
    if (recenter && tracked) {
      recenter = false
      for (const target of windows) target.placed = false
    }
    if (tracked) {
      for (const target of windows) {
        layout(target)
        showScrollbar(target, performance.now())
      }
    }
    makeLight()
    if (reopen && mainScene.placed) {
      reopen = false
      log('page reopened as a spatial one')
      openScene(mainWindow, mainWindow.location.href, '', mainScene)
    }
    world.updateMatrixWorld()
    for (const { dom } of windows) dom?.placeEdges()

    // Nearer scenes are painted over farther ones; planes inside by depth.
    const byDistance = windows
      .filter(w => w.dom && w.holder.visible)
      .sort((a, b) => b.holder.position.distanceTo(head) - a.holder.position.distanceTo(head))
    byDistance.forEach((target, order) => {
      for (const view of target.dom!.views) view.mesh.renderOrder = order * 1000 + Math.min(view.paintOrder, 998)
      target.outline.renderOrder = order * 1000 + 998.5
      for (const mesh of chromeOf(target)) mesh.renderOrder = order * 1000 + (mesh === target.scrollbar.thumb ? 999.5 : 999)
    })

    for (const input of inputs) {
      if (!input.source || !input.controller.visible || !interactive()) {
        input.cursor.visible = input.line.visible = false
        if (keyboard.editor) keyboard.release(handOf(input))
        continue
      }
      if (input.hand.mesh.visible) input.hand.update()
      updateRay(input)
      const axes = input.source.gamepad?.axes
      const dead = (value = 0) => (Math.abs(value) < 0.15 ? 0 : value)
      const stickX = dead(axes?.[2])
      const stickY = dead(axes?.[3])
      if (input.grab) {
        if (!pairGrab) updateGrab(input, stickY, Math.abs(stickX) > Math.abs(stickY) ? stickX : 0, delta)
        continue
      }
      if (input.carry) {
        const { carry } = input
        carry.distance = Math.min(2, Math.max(0.3, carry.distance - stickY * delta))
        keyboard.moveTo(pointAt(input, carry.distance).add(carry.offset), head)
        showPointer(input, carry.distance)
        continue
      }
      if (input.slide) {
        updateSlide(input)
        showPointer(input, null)
        continue
      }
      if (input.resize) {
        updateResize(input)
        showPointer(input, null)
        continue
      }
      if (!input.gesture?.dragging && !pair) pick(input)
      updateGesture(input)
      if ((stickX || stickY) && !input.gesture) {
        const beside = input.chromeHit?.action === 'scroll' ? input.chromeHit.window : null
        if (beside) beside.dom?.scrollPage(beside.win.scrollY + stickY * 1100 * delta)
        else input.pointer.scroll(stickX * 1100 * delta, stickY * 1100 * delta)
      }
    }
    updatePair()
    updatePairGrab()
    for (const target of windows) {
      for (const mesh of chromeOf(target)) {
        const lit = inputs.some(({ chromeHit, grab, slide, resize }) =>
          (slide?.window === target && mesh === target.scrollbar.thumb) ||
          (resize?.window === target && mesh === target.corner) ||
          (chromeHit?.window === target && chromeHit.action === mesh.userData.action) ||
          grab?.window.bar === mesh)
        const usable = canBrowse(target, mesh.userData.action as ChromeAction)
        ;(mesh.material as MeshBasicMaterial).opacity = !usable || mesh === target.scrollbar.track ? 0.25 : lit ? 1 : 0.7
      }
    }
    for (const { win } of windows) {
      for (const step of [...getRegistry(win).motions]) step()
    }
    content.tick(delta)
    textInput?.poll()
    keyboard.update()
    keyboard.bar.material.opacity = inputs.some(i => i.carry || i.onKeyboardBar) ? 1 : 0.7
    const edited = keyboard.editor?.field.ownerDocument
    caret.update(edited && windows.find(w => w.win.document === edited)?.dom, keyboard.editor)
    // Uploading between two draw calls, as three does by itself, splits the render
    // pass of tiled GPUs: the eye drawn first then flickers.
    for (const { dom, holder } of windows) {
      if (holder.visible) dom?.textures.forEach(upload)
    }
    if (keyboard.editor) upload(keyboard.texture)
    notice.point(inputs.map(input => input.notice).find(action => action && action !== 'none') ?? 'none')
    if (notice.mesh.visible) upload(notice.texture)
    Object.values(icons).forEach(upload)
    content.uploadNext(upload)
    renderer.render(world, camera)
    const now = performance.now()
    for (const { dom, pump, holder } of windows) {
      if (dom && dom.captures !== seen.get(dom)) {
        seen.set(dom, dom.captures)
        captures.count += 1
        captures.total += dom.lastCost
        captures.worst = Math.max(captures.worst, dom.lastCost)
        if (!dom.wasPartial && quality.capture(time, dom.lastCost)) applyQuality()
      }
      if (holder.visible || dom?.captures === 0) dom?.update(now)
      pump?.pump()
    }
  }

  const uploaded = new WeakMap<Texture, number>()
  function upload(texture: Texture) {
    if (uploaded.get(texture) === texture.version) return
    uploaded.set(texture, texture.version)
    renderer.initTexture(texture)
  }

  function dispose() {
    if (disposed) return
    log('leaving')
    disposed = true
    const errors: unknown[] = []
    const attempt = (task: () => void) => {
      try {
        task()
      } catch (error) {
        errors.push(error)
      }
    }
    attempt(() => session.removeEventListener('visibilitychange', visibilityListener))
    mainWindow.removeEventListener('focus', pageFocusListener)
    mainWindow.removeEventListener('blur', pageFocusListener)
    attempt(() => frameTracking?.cancelAll())
    attempt(() => void renderer.setAnimationLoop(null))
    attempt(() => {
      // Three restarts its ordinary loop once it has seen the end itself.
      const stop = () => {
        renderer.xr.removeEventListener('sessionend', stop)
        void renderer.setAnimationLoop(null)
      }
      renderer.xr.addEventListener('sessionend', stop)
    })
    if (frames.count > 300) attempt(saveQuality)
    attempt(closeKeyboard)
    attempt(() => keyboard.dispose())
    attempt(() => caret.clear())
    attempt(() => notice.dispose())
    for (const undo of unlisten) attempt(undo)
    const destination = outside ?? (primary === mainScene ? null : primary.win.location.href)
    for (const target of [...windows]) attempt(() => destroyWindow(target))
    attempt(() => content.dispose())
    attempt(() => {
      if (light && 'texture' in light) light.dispose()
    })
    for (const { releaseVisuals, line, grip, hand } of inputs) {
      attempt(releaseVisuals)
      // The renderer keeps the spaces they are attached to.
      for (const mesh of [line, grip, hand.mesh]) mesh.removeFromParent()
    }
    for (const texture of Object.values(icons)) attempt(() => texture.dispose())
    attempt(() => {
      sky.geometry.dispose()
      sky.material.dispose()
    })
    attempt(() => visuals.dispose())
    for (const geometry of [barGeometry, buttonGeometry, cornerGeometry]) {
      attempt(() => geometry.dispose())
    }
    attempt(() => grid.dispose())
    attempt(() => renderer.renderLists.dispose())
    // The visitor followed a link in VR: show that page in the browser as well,
    // once the browser is done with the session.
    if (destination && destination !== mainWindow.location.href) setTimeout(() => mainWindow.location.assign(destination), 500)
    log('page restored')
    setTimeout(() => log('still running after the end'), 1500)
    if (errors.length) throw errors[0]
  }

  let ready: Promise<void>
  try {
    attachDocument(mainScene, mainWindow)
    ready = start()
  } catch (error) {
    dispose()
    throw error
  }

  /** Text needs pixels more than it needs 90 frames per second. */
  function calmFrameRate() {
    const { frameRate, supportedFrameRates } = session as unknown as XRSession
    if (!frameRate || frameRate <= CALM_FRAME_RATE) return
    if (!supportedFrameRates || !Array.from(supportedFrameRates).includes(CALM_FRAME_RATE)) return
    void (session as unknown as XRSession).updateTargetFrameRate(CALM_FRAME_RATE).catch(() => {})
  }

  async function start() {
    void loadSceneDefaults(mainWindow.document).then(found => {
      defaults = found
      for (const { win } of windows) getRegistry(win).sceneDefaults = found
    })
    const features = (session as unknown as XRSession).enabledFeatures
    floor = !features || Array.from(features).includes('local-floor')
    renderer.xr.setReferenceSpaceType(floor ? 'local-floor' : 'local')
    showSurroundings()
    calmFrameRate()
    // Before the session starts: afterwards this call would start the loop of the
    // ordinary page as well, which draws into the session's framebuffer.
    void renderer.setAnimationLoop(onFrame)
    log(`${mixedReality ? 'mixed reality' : 'virtual reality'}, keyboard ${(session as { isSystemKeyboardSupported?: boolean }).isSystemKeyboardSupported ?? 'unknown'}, page ${mainWindow.document.hasFocus() ? 'focused' : 'not focused'}`)
    // The first image is prepared while the headset is still switching over.
    const [capture] = await Promise.allSettled([
      mainScene.dom!.capture(),
      renderer.xr.setSession(session as unknown as XRSession)
        .then(() => {
          if (disposed) return
          renderer.xr.getReferenceSpace()?.addEventListener('reset', () => {
            recenter = true
          })
        }),
    ]).then(results => {
      const [first, second] = results
      if (second.status === 'rejected' && !disposed) throw second.reason
      return [first]
    })
    if (capture?.status === 'rejected') {
      report('capture-failed', String(capture.reason))
    }
  }

  /**
   * Properties of the session and its layer, read while it runs. After the end
   * they belong to objects the browser is taking down; the Quest 2 crashed there.
   */
  const facts = {
    targetFrameRate: null as number | null,
    framebuffer: null as [number, number] | null,
    systemKeyboard: (session as { isSystemKeyboardSupported?: boolean }).isSystemKeyboardSupported ?? null,
  }
  function readFacts() {
    facts.targetFrameRate = (session as unknown as XRSession).frameRate ?? null
    const layer = renderer.xr.getBaseLayer() as unknown as Record<string, number> | null
    if (!layer) return
    facts.framebuffer = [
      layer.framebufferWidth ?? layer.textureWidth ?? 0, layer.framebufferHeight ?? layer.textureHeight ?? 0,
    ]
  }

  function getDiagnostics(): SpatialCompatDiagnostics {
    const average = ({ total, count }: { total: number; count: number }) => (count ? total / count : 0)
    const round = (value: number) => Math.round(value * 10) / 10
    return {
      seconds: round((performance.now() - startedAt) / 1000),
      framesPerSecond: frames.total ? round((frames.count * 1000) / frames.total) : 0,
      slowFrames: frames.slow,
      worstFrameMs: round(frames.worst),
      targetFrameRate: facts.targetFrameRate,
      framebuffer: facts.framebuffer,
      viewport: eyeViewport(),
      quality: {
        ...quality.levels, foveation: foveation(), pixelRatio: pixelRatio(),
        viewportScale: viewportScale(), viewportFixed,
      },
      page: [mainWindow.innerWidth, mainWindow.innerHeight],
      captures: captures.count,
      averageCaptureMs: round(average(captures)),
      worstCaptureMs: round(captures.worst),
      systemKeyboard: facts.systemKeyboard,
      events: [...events],
    }
  }

  return {
    ready,
    dispose,
    getDiagnostics,
    locateKey: key => keyboard.locate(key)?.toArray() ?? null,
    getCompatibilityIssues: () => issues.map(issue => ({ ...issue })),
    getScenes: () =>
      windows.map(({ name, win, holder, dom, scale }) => ({
        name,
        url: win.location.href,
        position: holder.position.toArray(),
        scale,
        visible: holder.visible,
        planes: (dom?.views ?? []).length,
        captureMs: dom?.lastCost ?? 0,
        captures: dom?.captures ?? 0,
      })),
  }
}
