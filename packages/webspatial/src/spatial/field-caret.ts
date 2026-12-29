import type { DomScene, TextPlace } from './dom-scene'
import { fieldCaret, fieldScroll } from './field-writer'
import { shownText } from './snapshot'
import type { TextEditor } from './text-editor'

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * The text cursor of the field edited with the keyboard in the scene. The image of
 * the page shows it as a letter of the text. Places in the text are read from such
 * an image as well: nothing here relies on the browser setting text in an image
 * just like in the page.
 */
export class FieldCaret {
  private field: HTMLElement | null = null
  private dom: DomScene | null = null
  private known: { field: HTMLElement; key: string; places: Promise<TextPlace[] | null> } | null = null
  private followed = ''
  /** Presses whose place in the text is being looked up. */
  private looking = 0
  private context: CanvasRenderingContext2D | null = null

  constructor(private readonly log: (text: string) => void = () => {}) {}

  private keyOf({ field, value }: TextEditor) {
    return `${field.offsetWidth},${field.offsetHeight},${value}`
  }

  private placesOf(dom: DomScene, editor: TextEditor) {
    const key = this.keyOf(editor)
    const { field, value } = editor
    if (this.known?.key !== key || this.known.field !== field) {
      const places = dom.textPlaces(field, value).catch(() => null)
        .then(found => {
          if (!found) {
            this.log('places in the text could not be read; measured instead')
            if (this.known?.key === key) this.known = null
          }
          return found ? this.kerned(field, shownText(field, value), found) : this.measured(editor)
        })
      this.known = { field, key, places }
    }
    return this.known.places
  }

  private inner(field: HTMLElement) {
    const style = field.ownerDocument.defaultView!.getComputedStyle(field)
    const left = field.clientLeft + px(style.paddingLeft)
    return { style, left, width: field.clientWidth - px(style.paddingLeft) - px(style.paddingRight) }
  }

  private widthOf(field: HTMLElement, text: string) {
    const { style } = this.inner(field)
    const context = this.context ??= field.ownerDocument.createElement('canvas').getContext('2d')!
    context.font = style.font
    return context.measureText(text).width + text.length * px(style.letterSpacing)
  }

  /** The marks keep pairs such as "Av" from moving together, and are letters for `letter-spacing`. */
  private kerned(field: HTMLElement, text: string, places: TextPlace[]): TextPlace[] {
    const { textAlign, letterSpacing } = this.inner(field).style
    const shift = textAlign === 'center' ? 0.5 : /right|end/.test(textAlign) ? 1 : 0
    const alone = new Map<string, number>()
    const lines: TextPlace[][] = []
    for (const place of places) {
      const line = lines.at(-1)
      if (line && Math.abs(line[0]!.y - place.y) < 3) line.push(place)
      else lines.push([place])
    }
    return lines.flatMap(line => {
      const start = line[0]!.offset
      let sum = 0
      const closer = line.map(({ offset }, i) => {
        if (i > 0) {
          const letter = text.slice(line[i - 1]!.offset, offset)
          if (!alone.has(letter)) alone.set(letter, this.widthOf(field, letter))
          sum += alone.get(letter)!
        }
        return this.widthOf(field, text.slice(start, offset)) - sum - i * px(letterSpacing)
      })
      const aside = closer.at(-1)! * shift
      return line.map((place, i) => ({ ...place, x: place.x + closer[i]! - aside }))
    })
  }

  /** As the page itself would set one line. */
  private measured({ field, value }: TextEditor): TextPlace[] | null {
    if (field.localName !== 'input') return null
    const { left: edge, width, style } = this.inner(field)
    const shown = shownText(field, value)
    const spare = Math.max(0, width - this.widthOf(field, shown))
    const left = edge + (style.textAlign === 'center' ? spare / 2 : /right|end/.test(style.textAlign) ? spare : 0)
    let offset = 0
    return [...value, ''].map(character => {
      const place = { offset, x: left + this.widthOf(field, shown.slice(0, offset)), y: field.offsetHeight / 2 }
      offset += character.length
      return place
    })
  }

  /** The place in the text closest to a point of the page's viewport. */
  async offsetAt(dom: DomScene, editor: TextEditor, at: { x: number; y: number }): Promise<number | null> {
    const { field } = editor
    const box = dom.boxOn(field)
    if (!box) return null
    const point = box.view.layer.live.inverse().transformPoint(at)
    const x = point.x - box.x + (fieldScroll.get(field) ?? 0)
    const y = point.y - box.y
    this.looking += 1
    const places = await this.placesOf(dom, editor).finally(() => { this.looking -= 1 })
    if (!places?.length) return null
    const line = places.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a)).y
    const { offset } = places.filter(place => Math.abs(place.y - line) < 3)
      .reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a))
    const ends = (list: TextPlace[] | null) => list && [list[0]!, list.at(-1)!].map(place => place.x.toFixed()).join(' to ')
    this.log(`field pressed at ${x.toFixed()}: place ${offset} of ${editor.value.length}, ` +
      `painted ${ends(places)}, measured ${ends(this.measured(editor))}`)
    return offset
  }

  /** Every frame; does something only after a change. */
  update(dom: DomScene | null | undefined, editor: TextEditor | null) {
    if (!dom || !editor || !editor.field.isConnected) {
      this.clear()
      return
    }
    const { field, offset } = editor
    if (this.field !== field) {
      this.clear()
      this.field = field
      this.dom = dom
    }
    // The cursor is about to go where the field was pressed; not to the end before.
    if (this.looking) return
    if (fieldCaret.get(field) !== offset) {
      fieldCaret.set(field, offset)
      dom.invalidate()
    }
    if (field.localName !== 'input') return
    const key = `${offset},${this.keyOf(editor)}`
    if (key === this.followed) return
    this.followed = key
    void this.follow(dom, editor, key)
  }

  /** Moves a text longer than its field so that the cursor is in view. */
  private async follow(dom: DomScene, editor: TextEditor, key: string) {
    const { field, value, offset } = editor
    const { left, width } = this.inner(field)
    const before = fieldScroll.get(field) ?? 0
    let scroll = 0
    // Reading places takes a moment, and most texts are far from filling a field.
    if (this.widthOf(field, value) * 1.3 > width) {
      const places = await this.placesOf(dom, editor)
      if (this.followed !== key || !places?.length) return
      const right = left + width
      const x = (places.find(place => place.offset >= offset) ?? places.at(-1)!).x
      scroll = Math.min(before, Math.max(0, places.at(-1)!.x + 2 - right))
      scroll = Math.max(0, Math.min(Math.max(scroll, x + 2 - right), x - left))
    }
    if (Math.abs(scroll - before) <= 0.5) return
    fieldScroll.set(field, scroll)
    dom.invalidate()
  }

  clear() {
    if (!this.field) return
    fieldScroll.delete(this.field)
    fieldCaret.delete(this.field)
    this.dom?.invalidate()
    this.field = this.dom = this.known = null
    this.followed = ''
  }
}
