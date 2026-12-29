import type { DomScene, LayerHit } from './dom-scene'
import { pageScroll } from './layers'

const FOCUSABLE =
  'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable=""],[contenteditable="true"]'

/** CSS px. Hands shake: further than that, a press is a drag. */
const PAN_START = 40

const NOT_TEXT = /^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/

/** The field that a click here lets the visitor type into. */
export function textFieldAt(element: Element): HTMLElement | null {
  const field = element.closest<HTMLElement>(
    'input,textarea,[contenteditable=""],[contenteditable="true"]',
  ) ?? (element.closest('label') as HTMLLabelElement | null)?.control
  if (!field) return null
  const { localName, type, disabled, readOnly } = field as HTMLInputElement
  if (disabled || readOnly) return null
  if (localName === 'input') return NOT_TEXT.test(type) ? null : field
  return localName === 'textarea' || field.isContentEditable ? field : null
}

/**
 * Drives real DOM elements from one XR input source. Events are synthetic
 * (`isTrusted: false`); activation behaviour of links, buttons, labels and
 * checkboxes still runs because the browser performs it for dispatched clicks.
 */
export class DomPointer {
  target: Element | null = null
  scene: DomScene | null = null
  private pressed: Element | null = null
  private captured: Element | null = null
  private x = 0
  private y = 0
  private moved = false
  private opensField = false
  /** The page may be dragged along with this press. */
  private pannable = false
  private panning: Element | null = null
  /** The last press scrolled, so it was neither a click nor a tap. */
  panned = false
  private startX = 0
  private startY = 0

  constructor(
    readonly pointerId: number,
    private readonly primary: boolean,
    private readonly onIssue: (code: string, message: string) => void,
    /** A click that would put the text cursor into a field, `at` in it if not on its label. */
    private readonly onTextField: (field: HTMLElement, at: { x: number; y: number } | null) => void = () => {},
  ) {}

  setCapture(element: Element | null) {
    this.captured = element
  }

  hasCapture(element: Element) {
    return this.captured === element
  }

  /** The field that completing this press would open the keyboard for. */
  get pressedField(): HTMLElement | null {
    const { pressed, target } = this
    if (!pressed || !target || !this.opensField || (this.moved && target !== pressed)) return null
    const field = textFieldAt(pressed)
    return field && field === textFieldAt(target) ? field : null
  }

  get isPressed() {
    return this.pressed !== null
  }

  private init(hit: { x: number; y: number }, extra: object = {}) {
    return {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: this.scene!.win,
      clientX: hit.x,
      clientY: hit.y,
      screenX: hit.x,
      screenY: hit.y,
      pointerId: this.pointerId,
      pointerType: 'mouse',
      isPrimary: this.primary,
      width: 1,
      height: 1,
      buttons: this.pressed ? 1 : 0,
      pressure: this.pressed ? 0.5 : 0,
      button: 0,
      ...extra,
    }
  }

  private fire(target: Element, type: string, init: object): boolean {
    const realm = target.ownerDocument.defaultView as unknown as typeof globalThis
    if (!realm || !target.isConnected) return true
    const Constructor = type.startsWith('mouse') ? realm.MouseEvent : realm.PointerEvent
    return target.dispatchEvent(new Constructor(type, init as PointerEventInit))
  }

  /** The same point where the ordinary 2D page shows it, so that handlers can
   * compare `clientX/Y` with `getBoundingClientRect()` as usual. */
  private toClient({ view, x, y }: LayerHit) {
    const { live } = view.layer
    return { x: live.a * x + live.c * y + live.e, y: live.b * x + live.d * y + live.f }
  }

  private setTarget(next: Element | null, scene: DomScene | null, at: { x: number; y: number }) {
    const previous = this.target
    if (previous === next) return
    const path = (element: Element | null) => {
      const chain: Element[] = []
      for (let e = element; e; e = e.parentElement) chain.push(e)
      return chain
    }
    const from = path(previous)
    const to = path(next)
    const sameDocument = previous?.ownerDocument === next?.ownerDocument
    if (previous && this.scene) {
      const init = this.init(at, { button: -1, relatedTarget: sameDocument ? next : null })
      this.fire(previous, 'pointerout', init)
      this.fire(previous, 'mouseout', { ...init, button: 0 })
      for (const element of from) {
        if (to.includes(element)) break
        this.fire(element, 'pointerleave', { ...init, bubbles: false, cancelable: false })
        this.fire(element, 'mouseleave', { ...init, button: 0, bubbles: false, cancelable: false })
      }
    }
    this.target = next
    this.scene = scene
    if (next && scene) {
      const init = this.init(at, { button: -1, relatedTarget: sameDocument ? previous : null })
      this.fire(next, 'pointerover', init)
      this.fire(next, 'mouseover', { ...init, button: 0 })
      for (const element of to.filter(e => !from.includes(e)).reverse()) {
        this.fire(element, 'pointerenter', { ...init, bubbles: false, cancelable: false })
        this.fire(element, 'mouseenter', { ...init, button: 0, bubbles: false, cancelable: false })
      }
    }
  }

  /** Returns true when the hovered element changed. */
  move(hit: LayerHit | null, element: Element | null): boolean {
    const at = hit ? this.toClient(hit) : { x: this.x, y: this.y }
    if (this.panning) {
      if (!hit || hit.scene !== this.scene) return false
      this.scrollFrom(this.panning, this.x - at.x, this.y - at.y)
      this.x = at.x
      this.y = at.y
      return false
    }
    if (hit && hit.scene === this.scene && this.startsPan(at)) return true
    const before = this.target
    // While pressed, the origin document keeps receiving the drag.
    if (!(this.pressed && hit?.scene !== this.scene)) {
      this.setTarget(hit ? element : null, hit?.scene ?? null, at)
    }
    if (hit && (at.x !== this.x || at.y !== this.y)) {
      this.x = at.x
      this.y = at.y
      if (Math.hypot(at.x - this.startX, at.y - this.startY) > 12) this.moved = true
      const target = this.captured ?? this.target
      if (target && this.scene) {
        const init = this.init(at, { button: -1 })
        this.fire(target, 'pointermove', init)
        this.fire(target, 'mousemove', { ...init, button: 0 })
      }
      if (this.pressed) this.dragRange(this.pressed, at)
    }
    return before !== this.target
  }

  /** As on a touch screen: a drag scrolls unless the page uses it for itself. */
  private startsPan(at: { x: number; y: number }): boolean {
    const { pressed, scene } = this
    if (!pressed || !scene || !this.pannable || this.captured) return false
    const dx = this.startX - at.x
    const dy = this.startY - at.y
    if (Math.hypot(dx, dy) < PAN_START) return false
    const vertical = Math.abs(dy) >= Math.abs(dx)
    this.pannable = false // Decided once per press.
    for (let e: Element | null = pressed; e; e = e.parentElement) {
      const action = scene.win.getComputedStyle(e).touchAction
      if (action && !/auto|manipulation/.test(action) && !action.includes(vertical ? 'pan-y' : 'pan-x')) return false
    }
    if (!this.scrollerOf(pressed, vertical ? 0 : dx, vertical ? dy : 0)) return false
    this.cancel()
    this.panning = pressed
    this.panned = true
    this.x = at.x
    this.y = at.y
    return true
  }

  down() {
    this.panned = false
    this.panning = null
    this.pannable = false
    const { target, scene } = this
    if (!target || !scene) return
    this.pressed = target
    this.moved = false
    this.opensField = false
    this.startX = this.x
    this.startY = this.y
    const at = { x: this.x, y: this.y }
    const pointer = this.fire(target, 'pointerdown', this.init(at))
    const mouse = pointer
      ? this.fire(target, 'mousedown', this.init(at, { detail: 1 }))
      : false
    this.pannable = mouse && !target.closest('input,select,textarea,[contenteditable=""],[contenteditable="true"],[draggable="true"]')
    if (mouse) {
      const focusable = target.closest<HTMLElement>(FOCUSABLE)
      const active = scene.win.document.activeElement as HTMLElement | null
      // Real focus would open the headset's own keyboard.
      this.opensField = textFieldAt(target) !== null
      if (this.opensField) return
      if (focusable) focusable.focus({ preventScroll: true })
      else active?.blur?.()
    }
    this.dragRange(target, at)
  }

  /** `click: false` ends the press without activating anything. */
  up(click: boolean) {
    this.panning = null
    const { pressed, scene } = this
    if (!pressed || !scene) return
    const at = { x: this.x, y: this.y }
    // Hands shake: just beside a small control still means the control.
    const released = this.moved || !this.target ? this.target : pressed
    const receiver = this.captured ?? released ?? pressed
    this.pressed = null
    this.captured = null
    this.fire(receiver, 'pointerup', this.init(at))
    this.fire(receiver, 'mouseup', this.init(at, { detail: 1 }))
    if (!click || !released) return
    // A click goes to the nearest common ancestor of press and release.
    let target: Element | null = released
    while (target && !target.contains(pressed)) target = target.parentElement
    if (!target || (this.moved && target !== pressed)) return
    const control = target.closest('button,input,select,textarea,option')
    if (control?.matches(':disabled')) return
    const field = textFieldAt(target)
    // A click on a label focuses its field natively; the page has seen the event
    // by the time it reaches the window.
    const keepFocus = (event: Event) => event.preventDefault()
    const labelled = field !== null && !field.contains(target)
    if (labelled) scene.win.addEventListener('click', keepFocus)
    this.fire(target, 'click', this.init(at, { detail: 1 }))
    if (labelled) scene.win.removeEventListener('click', keepFocus)
    // Pulling a trigger moves the hand. As with a mouse, where the press began counts.
    const began = { x: this.startX, y: this.startY }
    if (this.opensField && field?.isConnected) this.onTextField(field, field.contains(target) ? began : null)
    const select = target.closest('select')
    if (select) this.advanceSelect(select)
  }

  cancel() {
    this.panning = null
    const { pressed } = this
    if (pressed && this.scene) {
      this.pressed = null
      this.captured = null
      this.fire(pressed, 'pointercancel', this.init({ x: this.x, y: this.y }))
    }
  }

  leave() {
    this.cancel()
    this.setTarget(null, null, { x: this.x, y: this.y })
  }

  scroll(dx: number, dy: number) {
    const { target, scene } = this
    if (!target || !scene) return
    const realm = scene.win as unknown as typeof globalThis
    const proceed = target.dispatchEvent(
      new realm.WheelEvent('wheel', {
        ...this.init({ x: this.x, y: this.y }), deltaX: dx, deltaY: dy,
      }),
    )
    if (proceed) this.scrollFrom(target, dx, dy)
  }

  /** What scrolling by this much from an element would move. */
  private scrollerOf(from: Element, dx: number, dy: number): Element | null {
    const { win } = this.scene!
    const can = (size: number, client: number, position: number, delta: number) =>
      delta !== 0 && size > client + 1 && (delta < 0 ? position > 0 : position < size - client - 1)
    const root = win.document.scrollingElement
    const page = pageScroll(win)
    for (let e: Element | null = from; e; e = e.parentElement) {
      if (e === root) break
      const style = win.getComputedStyle(e)
      if (
        (/auto|scroll/.test(style.overflowY) && can(e.scrollHeight, e.clientHeight, e.scrollTop, dy)) ||
        (/auto|scroll/.test(style.overflowX) && can(e.scrollWidth, e.clientWidth, e.scrollLeft, dx))
      ) return e
    }
    return root && (
      can(page.maxY, 0, page.y, dy) || can(page.maxX, 0, page.x, dx)
    ) ? root : null
  }

  private scrollFrom(from: Element, dx: number, dy: number) {
    const { scene } = this
    const scroller = scene && this.scrollerOf(from, dx, dy)
    if (!scroller) return
    const before = [scroller.scrollLeft, scroller.scrollTop]
    scroller.scrollBy({ left: dx, top: dy, behavior: 'instant' })
    if (scroller.scrollLeft === before[0] && scroller.scrollTop === before[1]) return
    // Browsers send `scroll` when they next draw the page, which a headset may not
    // do during a session.
    scene.scrolled(scroller)
  }

  private dragRange(element: Element, at: { x: number; y: number }) {
    const input = element as HTMLInputElement
    if (input.localName !== 'input' || input.type !== 'range' || input.disabled) return
    const box = input.getBoundingClientRect()
    const min = Number(input.min || 0)
    const max = Number(input.max || 100)
    const ratio = Math.min(1, Math.max(0, (at.x - box.left) / box.width))
    this.setValue(input, String(min + ratio * (max - min)))
  }

  private advanceSelect(select: HTMLSelectElement) {
    // The native popup is not part of the page and cannot be shown in VR.
    this.onIssue('select-popup-replaced', '<select> has no popup in the spatial scene; each click chooses the next option')
    const options = Array.from(select.options)
    for (let step = 1; step <= options.length; step += 1) {
      const option = options[(select.selectedIndex + step) % options.length]!
      if (option.disabled || option.hidden) continue
      this.setValue(select, option.value)
      return
    }
  }

  private setValue(control: HTMLInputElement | HTMLSelectElement, value: string) {
    const before = control.value
    // The prototype setter keeps React's value tracking informed of the change.
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(control), 'value',
    )?.set
    if (setter) setter.call(control, value)
    else control.value = value
    if (control.value === before) return
    const realm = control.ownerDocument.defaultView as unknown as typeof globalThis
    control.dispatchEvent(new realm.Event('input', { bubbles: true, composed: true }))
    control.dispatchEvent(new realm.Event('change', { bubbles: true }))
  }
}
