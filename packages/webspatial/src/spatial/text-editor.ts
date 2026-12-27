import { FieldWriter } from './field-writer'
import type { Field } from './field-writer'
import { toKana, toKatakana } from './kana'

export type Script = 'latin' | 'hiragana' | 'katakana'

/** Types single keys into a page's text field, for the keyboard in the scene. */
export class TextEditor {
  private readonly writer: FieldWriter
  private text: string
  private caret: number
  /** Letters before the caret that are not yet kana. */
  private pending = 0
  private open = true

  constructor(readonly field: Field) {
    this.writer = new FieldWriter(field)
    this.text = this.writer.written
    this.caret = this.text.length
    this.writer.announce()
  }

  get value() {
    return this.text
  }

  /** Of the text cursor, in UTF-16 units. */
  get offset() {
    return this.caret
  }

  moveTo(offset: number, script: Script) {
    this.sync()
    if (offset === this.caret) return
    this.settle(script)
    this.caret = Math.min(this.text.length, Math.max(0, offset))
    this.writer.select(this.caret)
  }

  /** By whole characters. */
  moveBy(steps: number, script: Script) {
    this.sync()
    const way = steps < 0
      ? [...this.text.slice(0, this.caret)].slice(steps)
      : [...this.text.slice(this.caret)].slice(0, steps)
    if (way.length) this.moveTo(this.caret + Math.sign(steps) * way.join('').length, script)
  }

  /** Takes over text the page itself changed, e.g. by clearing a sent message. */
  sync() {
    const now = this.writer.read()
    if (now === this.writer.written) return
    this.text = this.writer.written = now
    this.caret = now.length
    this.pending = 0
  }

  private apply(text: string, caret: number, inputType: string, data: string | null) {
    const { maxLength } = this.field
    if (maxLength !== undefined && maxLength >= 0 && text.length > maxLength && text.length > this.text.length) {
      return false
    }
    if (!this.writer.allows(inputType, data)) return false
    this.text = text
    this.caret = caret
    this.writer.write(text, inputType, data, caret)
    this.sync()
    return true
  }

  private replaceBefore(length: number, value: string, data = value) {
    const start = this.caret - length
    return this.apply(
      this.text.slice(0, start) + value + this.text.slice(this.caret),
      start + value.length, 'insertText', data,
    )
  }

  /** Ends the composition: a lone `n` becomes ん. */
  settle(script: Script) {
    const run = this.text.slice(this.caret - this.pending, this.caret)
    const { pending } = this
    this.pending = 0
    if (!run || script === 'latin') return
    const { kana } = toKana(run, true)
    if (kana !== run) this.replaceBefore(pending, script === 'katakana' ? toKatakana(kana) : kana)
  }

  insert(value: string, script: Script) {
    this.sync()
    if (!this.writer.key('keydown', value)) return
    if (script !== 'latin' && /^[a-z]$/i.test(value)) {
      const run = this.text.slice(this.caret - this.pending, this.caret) + value
      const { kana, rest } = toKana(run)
      const shown = (script === 'katakana' ? toKatakana(kana) : kana) + rest
      if (this.replaceBefore(this.pending, shown, value)) {
        this.pending = Math.min(rest.length, this.caret)
      }
    } else {
      this.settle(script)
      this.replaceBefore(0, value)
    }
    this.writer.key('keyup', value)
  }

  backspace() {
    this.sync()
    if (this.writer.key('keydown', 'Backspace') && this.caret > 0) {
      // Never half of a surrogate pair.
      const last = [...this.text.slice(0, this.caret)].at(-1)!.length
      const pending = Math.max(0, this.pending - last)
      if (this.apply(
        this.text.slice(0, this.caret - last) + this.text.slice(this.caret),
        this.caret - last, 'deleteContentBackward', null,
      )) this.pending = pending
    }
    this.writer.key('keyup', 'Backspace')
  }

  /** Returns true when editing is complete. */
  enter(script: Script): boolean {
    if (this.pending) {
      this.settle(script)
      return false
    }
    const proceed = this.writer.key('keydown', 'Enter')
    if (proceed && this.writer.multiline) this.replaceBefore(0, '\n')
    else if (proceed) this.writer.submit()
    this.writer.key('keyup', 'Enter')
    return proceed && !this.writer.multiline
  }

  close(script: Script) {
    if (!this.open) return
    this.open = false
    if (this.field.isConnected) this.settle(script)
    this.writer.leave()
  }
}
