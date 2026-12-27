import {
  CanvasTexture, Group, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Ray,
  SRGBColorSpace, Vector3,
} from 'three'
import type { Texture } from 'three'
import * as keyboard from '../vendor/virtualkeyboard/index.js'
import type { KeyboardEvent } from '../vendor/virtualkeyboard/index.js'
import type { TextEditor, Script } from './text-editor'

/** Metres. */
const WIDTH = 0.62
const DISTANCE = 0.72
const DROP = 0.43
/** Its own pixels, drawn `DENSITY` times as fine. */
const LAYOUT_WIDTH = 620
const DENSITY = 2
const ORDER = 90_000
/** Height of a row with its gap. */
const ROW = 54 * DENSITY
/** Sliding along the space bar moves the text cursor by one character per step. */
const CARET_STEP = 14 * DENSITY
/** A press stays on its key until the ray has moved this far: hands shake while pinching. */
const HOLD_STILL = 26 * DENSITY
/** Upwards from a key with variants less is enough. */
const FLICK = 18 * DENSITY

const UP = new Vector3(0, 1, 0)

const SCRIPTS: Record<string, Script> = { ja: 'hiragana', kana: 'katakana' }
const OTHER_LANGUAGES = ['fr', 'es', 'ru']

/** English, and what the visitor or the page uses. */
export function keyboardLanguages(preferred: readonly string[]): string[] {
  const wanted = preferred.map(language => language.slice(0, 2).toLowerCase())
  const others = OTHER_LANGUAGES.filter(language => wanted.includes(language))
    .sort((a, b) => wanted.indexOf(a) - wanted.indexOf(b))
  return ['en', ...(wanted.includes('ja') ? ['ja', 'kana'] : []), ...others]
}

interface Point {
  x: number
  y: number
}

/** VirtualKeyboard-VR-Ready on a plane in the scene, for two hands. */
export class SceneKeyboard {
  readonly group = new Group()
  editor: TextEditor | null = null
  readonly texture: Texture
  private readonly board: Mesh<PlaneGeometry, MeshBasicMaterial>
  private readonly canvas: HTMLCanvasElement
  private readonly height: number
  private readonly languages: string[]
  private readonly points: [Point | null, Point | null] = [null, null]
  /** The hand that types; the library knows one pointer. */
  private driver: 0 | 1 = 0
  private held: {
    hand: 0 | 1
    from: Point
    still: boolean
    /** Steps the text cursor has been moved by; null while this is an ordinary press. */
    steps: number | null
  } | null = null
  /** To carry the keyboard by. */
  readonly bar: Mesh<PlaneGeometry, MeshBasicMaterial>
  /** Where the visitor put it, seen from the head towards the window. */
  private place: Vector3 | null = null
  private heading = 0
  private readonly inverse = new Matrix4()
  private readonly local = new Ray()

  constructor(document: Document, private readonly onDone: () => void, saved: unknown = null) {
    if (Array.isArray(saved) && saved.length === 3 && saved.every(Number.isFinite)) {
      this.place = new Vector3().fromArray(saved as number[])
    }
    const { navigator } = document.defaultView!
    this.languages = keyboardLanguages([
      document.documentElement?.lang ?? '', ...(navigator.languages ?? [navigator.language]),
    ])
    keyboard.init({
      languages: this.languages, language: this.languages[0],
      align: 'bottom', font: 'system-ui, "Noto Sans CJK JP", "Noto Sans JP", sans-serif',
      // Presses with a trigger or a pinch take longer than taps on glass.
      holdPopupTime: 500, keepPopup: true, margin: 6, fontSize: 21, buttonHeight: 48, buttonRadius: 8,
      colors: { board: '#202a30', idle: '#3f4a52', hover: '#5d6c77', down: '#5cb0a7', text: '#ffffff' },
    })
    keyboard.setScreenSizeInPixels(LAYOUT_WIDTH, 4 * 48 + 2 * 48 + 8 * 6, DENSITY)
    keyboard.events.addEventListener(keyboard.events.KEYDOWN, this.onKey)
    this.canvas = keyboard.getCanvas()
    this.height = (WIDTH * this.canvas.height) / this.canvas.width
    const texture = this.texture = new CanvasTexture(this.canvas)
    texture.colorSpace = SRGBColorSpace
    texture.generateMipmaps = false
    texture.minFilter = LinearFilter
    this.board = new Mesh(
      new PlaneGeometry(WIDTH, this.height),
      new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
    )
    this.board.renderOrder = ORDER
    this.bar = new Mesh(
      new PlaneGeometry(0.22, 0.018),
      new MeshBasicMaterial({ color: 0x9aa7ba, transparent: true, opacity: 0.7 }),
    )
    this.bar.position.set(0, -this.height / 2 - 0.03, 0)
    this.bar.renderOrder = ORDER
    this.group.add(this.board, this.bar)
    this.group.visible = false
  }

  private get script(): Script {
    return SCRIPTS[keyboard.getLanguage()] ?? 'latin'
  }

  private readonly onKey = ({ key, char }: KeyboardEvent) => {
    const { editor } = this
    if (!editor) return
    if (key === 'bksp') editor.backspace()
    else if (key === 'close') this.onDone()
    else if (key === 'enter') {
      if (editor.enter(this.script)) this.onDone()
    } else if (char !== null) {
      editor.insert(key === 'space' && this.script !== 'latin' ? '　' : char, this.script)
    } else editor.settle(this.script)
  }

  /** Within reach below the line of sight to `towards`. */
  open(editor: TextEditor, head: Vector3, towards: Vector3) {
    this.close()
    this.editor = editor
    const type = editor.field.type ?? ''
    if (/^(email|url|password)$/.test(type)) keyboard.selectLanguage('en')
    else keyboard.setLayout(
      /^(number|tel|date|time|month|week|datetime-local)$/.test(type) ? 'nump' : keyboard.getLanguage(),
    )
    const direction = towards.clone().sub(head).setY(0)
    if (direction.lengthSq() < 1e-4) direction.set(0, 0, -1)
    this.heading = Math.atan2(-direction.x, -direction.z)
    this.group.position.copy(this.place ?? new Vector3(0, -DROP, -DISTANCE))
      .applyAxisAngle(UP, this.heading).add(head)
    this.group.lookAt(head)
    this.group.visible = true
  }

  /** While carried. */
  moveTo(position: Vector3, head: Vector3) {
    this.group.position.copy(position)
    this.group.lookAt(head)
  }

  /** It opens here from now on. Returns what the constructor takes. */
  keepPlace(head: Vector3): number[] {
    this.place = this.group.position.clone().sub(head).applyAxisAngle(UP, -this.heading)
    return this.place.toArray()
  }

  moveCaret(offset: number) {
    this.editor?.moveTo(offset, this.script)
  }

  /** Distance along a world-space ray to the bar. */
  hitBar(ray: Ray): number | null {
    if (!this.editor) return null
    this.bar.updateWorldMatrix(true, false)
    const { origin, direction } = this.local.copy(ray)
      .applyMatrix4(this.inverse.copy(this.bar.matrixWorld).invert())
    const t = -origin.z / direction.z
    if (!(t > 0)) return null
    return Math.abs(origin.x + direction.x * t) < 0.125 && Math.abs(origin.y + direction.y * t) < 0.022
      ? t : null
  }

  close() {
    const { editor } = this
    if (!editor) return
    this.release()
    this.editor = null
    this.group.visible = false
    this.points.fill(null)
    editor.close(this.script)
  }

  /** Where a world-space ray meets the board. */
  hit(ray: Ray): { distance: number; at: Point } | null {
    if (!this.editor) return null
    this.group.updateWorldMatrix(true, false)
    this.local.copy(ray).applyMatrix4(this.inverse.copy(this.group.matrixWorld).invert())
    const { origin, direction } = this.local
    const t = -origin.z / direction.z
    if (!(t > 0)) return null
    const { width, height } = this.canvas
    const x = ((origin.x + direction.x * t) / WIDTH + 0.5) * width
    const y = (0.5 - (origin.y + direction.y * t) / this.height) * height
    // A held key follows the ray beyond the board. The room above the keys is only
    // there for popups.
    if (!this.held && (x < 0 || y < keyboard.getBoardTop() || x > width || y > height)) return null
    return { distance: t, at: { x, y } }
  }

  /** Every frame, for each hand; null away from the board. */
  point(hand: 0 | 1, at: Point | null) {
    this.points[hand] = at
  }

  press(hand: 0 | 1) {
    const at = this.points[hand]
    if (!at) return
    // Fast typing: the next key goes down before the last one is up.
    if (this.held && this.held.hand !== hand) this.lift(this.held.hand)
    this.driver = hand
    this.held = { hand, from: at, still: true, steps: null }
    // Hovering first: the library only knows a press of the key it is on.
    keyboard.setMousePos(at.x, at.y)
    keyboard.setMouseDown(true, at.x, at.y)
  }

  lift(hand: 0 | 1) {
    if (this.held?.hand !== hand) return
    this.move()
    if (this.held.steps !== null) {
      this.release(hand)
      return
    }
    this.held = null
    keyboard.setMouseDown(false)
  }

  /** Ends a press without typing. */
  release(hand?: 0 | 1) {
    if (hand !== undefined) this.points[hand] = null
    if (!this.held || (hand !== undefined && this.held.hand !== hand)) return
    this.held = null
    keyboard.setMousePos(-1e4, -1e4)
    keyboard.setMouseDown(false)
  }

  private move() {
    const { held, points } = this
    if (!held && !points[this.driver] && points[1 - this.driver]) this.driver = (1 - this.driver) as 0 | 1
    let at = points[this.driver]
    if (held) {
      const flicked = at !== null && held.from.y - at.y > Math.max(FLICK, Math.abs(at.x - held.from.x)) &&
        Boolean(keyboard.getActiveElement()?.extra)
      if (at && held.still && !flicked && Math.hypot(at.x - held.from.x, at.y - held.from.y) < HOLD_STILL) at = held.from
      else if (at) {
        const across = at.x - held.from.x
        const up = held.from.y - at.y
        if (held.still && keyboard.getActiveElement()?.char === 'space' && Math.abs(across) > Math.abs(up)) {
          held.steps = 0
        }
        // Leaving a key upwards asks for its variants, however short the way.
        const top = keyboard.getBoardTop()
        if (
          held.steps === null &&
          (held.still ? up > Math.abs(across) : at.y < top + 7 * DENSITY && held.from.y < top + ROW)
        ) keyboard.flickUp()
        held.still = false
        if (held.steps !== null) {
          const steps = Math.trunc(across / CARET_STEP)
          if (steps !== held.steps) this.editor?.moveBy(steps - held.steps, this.script)
          held.steps = steps
          at = held.from
        }
      } else held.still = false
    }
    keyboard.setMousePos(at?.x ?? -1e4, at?.y ?? -1e4)
  }

  /** Every frame, once both hands have pointed. */
  update() {
    if (!this.editor) return
    if (!this.editor.field.isConnected) {
      this.onDone()
      return
    }
    this.move()
    if (!keyboard.getTextureDirty()) return
    keyboard.setTextureDirty(false)
    this.texture.needsUpdate = true
  }

  /** World position of a key, for automated checks. */
  locate(key: string): Vector3 | null {
    const at = this.editor ? keyboard.locateKey(key) : null
    if (!at) return null
    const { width, height } = this.canvas
    return this.group.localToWorld(
      new Vector3((at.x / width - 0.5) * WIDTH, (0.5 - at.y / height) * this.height, 0),
    )
  }

  dispose() {
    this.close()
    keyboard.events.removeEventListener(keyboard.events.KEYDOWN, this.onKey)
    this.board.geometry.dispose()
    this.board.material.dispose()
    this.bar.geometry.dispose()
    this.bar.material.dispose()
    this.texture.dispose()
    this.group.removeFromParent()
  }
}
