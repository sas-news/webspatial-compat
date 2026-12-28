import { DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import type { DomScene } from './dom-scene'
import type { LayerView } from './dom-scene'
import { fieldCaret, fieldScroll, paintsCaret } from './field-writer'
import { OWN_UI } from './snapshot'
import type { TextEditor } from './text-editor'

const COPIED = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'fontVariant',
  'fontFeatureSettings', 'fontKerning', 'letterSpacing', 'wordSpacing', 'lineHeight',
  'textTransform', 'textIndent', 'textAlign', 'direction', 'tabSize',
] as const
const BLINK = 530
/** Letters begin and end a little inside their advance width, in CSS px. */
const BEARING = 3

/** Relative to the field's border box, in CSS px. */
interface Place {
  x: number
  y: number
  height: number
}

/** Positions of the characters in a field. Browsers only tell them for ordinary text. */
class FieldText {
  private readonly host: HTMLElement | null = null
  private readonly box: HTMLElement
  private readonly tail: Text | null = null
  private readonly single: boolean

  constructor(readonly field: HTMLElement) {
    const doc = field.ownerDocument
    this.single = field.localName === 'input'
    if (!this.single && field.localName !== 'textarea') {
      this.box = field
      return
    }
    const host = this.host = doc.createElement('div')
    host.setAttribute(OWN_UI, '')
    host.setAttribute('aria-hidden', 'true')
    host.style.cssText =
      'all:initial;position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none'
    // Out of reach of the page's styles.
    const root = host.attachShadow({ mode: 'open' })
    const box = this.box = doc.createElement('div')
    // Text exists at every position, also after a final line break.
    const end = doc.createElement('span')
    end.style.setProperty('-webkit-text-security', 'none')
    end.append(this.tail = doc.createTextNode('\u200b'))
    box.append(doc.createTextNode(''), end)
    root.append(box)
    doc.documentElement.append(host)
  }

  /** Lays the text out like the field does. */
  layout(text: string) {
    if (!this.host) return
    const { field, box } = this
    const style = field.ownerDocument.defaultView!.getComputedStyle(field)
    for (const name of COPIED) box.style[name] = style[name]
    const px = (value: string) => Number.parseFloat(value) || 0
    const padding = [px(style.paddingLeft), px(style.paddingRight), px(style.paddingTop)] as const
    Object.assign(box.style, {
      position: 'absolute',
      boxSizing: 'content-box',
      left: `${field.clientLeft + padding[0]}px`,
      top: this.single ? '0' : `${field.clientTop + padding[2]}px`,
      width: `${Math.max(1, field.clientWidth - padding[0] - padding[1])}px`,
      whiteSpace: this.single ? 'pre' : 'pre-wrap',
      overflowWrap: 'break-word',
    })
    box.style.setProperty(
      '-webkit-text-security', (field as HTMLInputElement).type === 'password' ? 'disc' : 'none',
    )
    ;(box.firstChild as Text).data = text
  }

  private rectAt(offset: number): DOMRect | null {
    const doc = this.field.ownerDocument
    const range = doc.createRange()
    const measure = (node: Text, from: number, to: number) => {
      range.setStart(node, from)
      range.setEnd(node, to)
      return range.getClientRects()[0] ?? null
    }
    if (this.host) {
      const text = this.box.firstChild as Text
      return offset < text.length ? measure(text, offset, offset + 1) : measure(this.tail!, 0, 1)
    }
    const walker = doc.createTreeWalker(this.box, 4 /* text */)
    let left = offset
    let last: Text | null = null
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (left < node.length) return measure(node, left, left + 1)
      left -= node.length
      if (node.length) last = node
    }
    if (!last) return null
    const { right, top, height } = measure(last, last.length - 1, last.length) ?? {}
    return right === undefined ? null : new DOMRect(right, top, 0, height)
  }

  /** Before scrolling; null where the browser gives no position. */
  placeOf(offset: number): Place | null {
    const { field } = this
    const rect = this.rectAt(offset)
    if (!this.host) {
      const box = field.getBoundingClientRect()
      const ratio = box.width ? field.offsetWidth / box.width : 1
      if (rect) return { x: (rect.left - box.left) * ratio, y: (rect.top - box.top) * ratio, height: rect.height * ratio }
      const style = field.ownerDocument.defaultView!.getComputedStyle(field)
      return {
        x: field.clientLeft + (Number.parseFloat(style.paddingLeft) || 0),
        y: field.clientTop + (Number.parseFloat(style.paddingTop) || 0),
        height: (Number.parseFloat(style.fontSize) || 16) * 1.2,
      }
    }
    if (!rect) return null
    // The host's corner is the field's.
    const origin = this.host.getBoundingClientRect()
    return {
      x: rect.left - origin.left,
      y: this.single ? (field.offsetHeight - rect.height) / 2 : rect.top - origin.top,
      height: rect.height,
    }
  }

  /** The inner edges between which a one-line text is visible. */
  get edges(): [number, number] | null {
    if (!this.single) return null
    const left = Number.parseFloat(this.box.style.left)
    return [left, left + Number.parseFloat(this.box.style.width)]
  }

  offsetAt(text: string, x: number, y: number): number {
    let best = text.length
    let least = Infinity
    let offset = 0
    for (const character of [...text, '']) {
      const place = this.placeOf(offset)
      if (place) {
        const above = place.y - y
        const below = y - place.y - place.height
        const apart = (this.single ? 0 : Math.max(0, above, below) * 1000) + Math.abs(place.x - x)
        if (apart < least) {
          least = apart
          best = offset
        }
      }
      offset += character.length
    }
    return best
  }

  dispose() {
    this.host?.remove()
  }
}

/**
 * The text cursor of the field edited with the keyboard in the scene. Where it
 * can, the page's image shows it as part of the text; it blinks as a mesh of its
 * own in empty fields and those that cannot hold it.
 */
export class FieldCaret {
  readonly mesh = new Mesh(
    new PlaneGeometry(1, 1),
    new MeshBasicMaterial({ side: DoubleSide, transparent: true, depthWrite: false }),
  )
  private text: FieldText | null = null
  private dom: DomScene | null = null
  private shown = { value: '', offset: -1, captures: -1 }
  private since = 0
  private found = false
  /** From measured to painted positions: `x * scale + shift`. */
  private fit = { scale: 1, shift: 0 }

  constructor(private readonly log: (text: string) => void = () => {}) {
    this.mesh.visible = false
    this.mesh.raycast = () => {}
  }

  private follow(editor: TextEditor, value = editor.value): FieldText {
    if (this.text?.field !== editor.field) {
      this.clear()
      this.text = new FieldText(editor.field)
    }
    this.text!.layout(value)
    return this.text!
  }

  /** The field's border box on its plane. Its own transforms are not considered. */
  private boxOn(dom: DomScene, field: HTMLElement) {
    const view = dom.ownerOf(field)
    if (!view) return null
    const { left, top, width, height } = field.getBoundingClientRect()
    const middle = view.layer.live.inverse()
      .transformPoint({ x: left + width / 2, y: top + height / 2 })
    return { view, x: middle.x - field.offsetWidth / 2, y: middle.y - field.offsetHeight / 2 }
  }

  /** The position in the text closest to a point of the page's viewport. */
  offsetAt(dom: DomScene, editor: TextEditor, at: { x: number; y: number }): number | null {
    const box = this.boxOn(dom, editor.field)
    if (!box) return null
    const point = box.view.layer.live.inverse().transformPoint(at)
    const x = point.x - box.x + (fieldScroll.get(editor.field) ?? 0)
    return this.follow(editor).offsetAt(
      editor.value, (x - this.fit.shift) / this.fit.scale, point.y - box.y,
    )
  }

  /**
   * The page's image can set text wider or narrower than the page itself, so the
   * measured positions are fitted to the letters that are really there.
   */
  private fitTo(dom: DomScene, view: LayerView, text: FieldText, value: string, x: number, y: number) {
    const { edges, field } = text
    const shown = value.trim()
    // Text that was scrolled is cut off; the last fit is the best there is.
    // A cursor beyond spaces would count as the end of the letters.
    if (!edges || !shown || shown !== value || fieldScroll.get(field)) return
    const start = text.placeOf(0)
    const end = text.placeOf(shown.length)
    if (!start || !end || end.x > edges[1]) return
    const margin = Math.min(2, edges[0] - field.clientLeft)
    const ink = dom.inkWithin(view, {
      x: x + edges[0] - margin, y: y + start.y, w: edges[1] - edges[0] + margin, h: start.height,
    })
    if (!ink) return
    const [from, to] = [ink[0] - x, ink[1] - x]
    let fit = { scale: 1, shift: 0 }
    if (Math.abs(from - start.x) > BEARING || Math.abs(to - end.x) > BEARING) {
      const scale = (to - from + 2) / (end.x - start.x)
      // Anything else is not the text, but e.g. a picture in the field.
      if (!(scale > 0.4 && scale < 2.5)) return
      fit = { scale, shift: from - 1 - start.x * scale }
    }
    if (Math.abs(fit.scale - this.fit.scale) > 0.02) {
      this.log(`text cursor fitted: measured ${start.x.toFixed()} to ${end.x.toFixed()}, painted ${from.toFixed()} to ${to.toFixed()}`)
    }
    this.fit = fit
  }

  /** Every frame; measures only after a change. */
  update(dom: DomScene | null | undefined, editor: TextEditor | null, now: number) {
    const { mesh, shown } = this
    if (!dom || !editor || !editor.field.isConnected) {
      if (this.text) this.clear()
      return
    }
    let { value, offset } = editor
    this.dom = dom
    if (paintsCaret(editor.field) && fieldCaret.get(editor.field) !== offset) {
      fieldCaret.set(editor.field, offset)
      dom.invalidate()
    }
    // New letters appear with the next image of the page. Until then the cursor
    // belongs to the older ones, or it would run ahead where painting takes long.
    const painted = dom.paintedField
    if (painted?.field === editor.field && painted.text !== (editor.field as HTMLInputElement).value) {
      value = painted.text
      offset = Math.min(offset, value.length)
    }
    const changed = value !== shown.value || offset !== shown.offset || this.text?.field !== editor.field
    if (changed || dom.captures !== shown.captures) {
      this.shown = { value, offset, captures: dom.captures }
      if (changed) this.since = now
      this.found = this.place(dom, editor, value, offset)
    }
    mesh.visible = this.found && !(value && paintsCaret(editor.field)) && Math.floor((now - this.since) / BLINK) % 2 === 0
  }

  private place(dom: DomScene, editor: TextEditor, value: string, offset: number): boolean {
    const { mesh } = this
    const { field } = editor
    const text = this.follow(editor, value)
    const box = this.boxOn(dom, field)
    if (!box) return false
    const { view } = box
    if (dom.paintedField?.field === field && dom.paintedField.text === value) {
      this.fitTo(dom, view, text, value, box.x, box.y)
    }
    const fitted = (at: number) => {
      const found = text.placeOf(at)
      return found && { ...found, x: found.x * this.fit.scale + this.fit.shift }
    }
    const place = fitted(offset)
    if (!place) return false
    let scroll = 0
    if (text.edges) {
      const [left, right] = text.edges
      const before = fieldScroll.get(field) ?? 0
      const end = fitted(value.length)?.x ?? place.x
      scroll = Math.min(before, Math.max(0, end + 2 - right))
      scroll = Math.max(0, Math.min(Math.max(scroll, place.x + 2 - right), place.x - left))
      if (Math.abs(scroll - before) > 0.5) {
        fieldScroll.set(field, scroll)
        dom.invalidate()
      } else scroll = before
    }
    const x = box.x + place.x - scroll
    const y = box.y + place.y
    if (mesh.parent !== view.group) view.group.add(mesh)
    // Between the pixels of its own plane and those of planes in front.
    mesh.renderOrder = view.mesh.renderOrder + 0.5
    // Centred between the characters: letters often start right at their edge.
    mesh.position.set(x, y + place.height / 2, view.mesh.position.z + 0.4)
    mesh.scale.set(1.5, place.height, 1)
    const style = field.ownerDocument.defaultView!.getComputedStyle(field)
    const color = [style.caretColor, style.color]
      .map(value => /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)/.exec(value)).find(Boolean)
    if (color) mesh.material.color.setStyle(`rgb(${color[1]},${color[2]},${color[3]})`)
    else mesh.material.color.set(dom.darkText ? 0x111111 : 0xffffff)
    const { clip, rect } = view.layer
    return x >= clip.x - rect.x && x <= clip.x - rect.x + clip.w &&
      y + place.height / 2 >= Math.max(box.y, clip.y - rect.y) &&
      y + place.height / 2 <= Math.min(box.y + field.offsetHeight, clip.y - rect.y + clip.h)
  }

  clear() {
    if (this.text) {
      fieldScroll.delete(this.text.field)
      if (fieldCaret.delete(this.text.field)) this.dom?.invalidate()
    }
    this.dom = null
    this.text?.dispose()
    this.text = null
    this.shown = { value: '', offset: -1, captures: -1 }
    this.fit = { scale: 1, shift: 0 }
    this.found = this.mesh.visible = false
    this.mesh.removeFromParent()
  }

  dispose() {
    this.clear()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
