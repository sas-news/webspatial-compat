import { FieldWriter, nativeActive } from './field-writer'
import type { Field } from './field-writer'
import { OWN_UI } from './snapshot'

/** An emptied field that is filled again this soon was overwritten, not erased. */
const OVERWRITE_MS = 80

/**
 * The first key of the headset's keyboard replaces everything a field held.
 * Finds out from the values alone what the visitor meant: text typed after the
 * earlier one, or an edit of it.
 */
export class EarlierText {
  private prefix: string | null = null
  private emptiedAt = -Infinity

  constructor(private readonly text: string) {}

  /** The complete text for a value of the keyboard's field. */
  complete(value: string, now: number): string {
    if (this.prefix === null && value === '') {
      this.emptiedAt = now
      return ''
    }
    if (this.prefix === null) {
      const erased = Number.isFinite(this.emptiedAt) && now - this.emptiedAt >= OVERWRITE_MS
      const edited = erased || value.startsWith(this.text) || this.text.startsWith(value)
      this.prefix = edited ? '' : this.text
    }
    return this.prefix + value
  }
}

/**
 * Lets the headset's keyboard type into a field of a page, through a plain field
 * of our own that really has the focus. The page sees the events of ordinary
 * typing (with `isTrusted: false`).
 */
export class TextInput {
  private readonly proxy: HTMLInputElement
  private readonly writer: FieldWriter
  private earlier: EarlierText
  private seen: string
  private open = true
  private shownAt: number | null = null
  private received = false
  private readonly listeners = new AbortController()

  constructor(
    readonly field: Field,
    /** The document that owns the session. */
    private readonly document: Document,
    private readonly log: (text: string) => void,
    private readonly onClose: () => void,
  ) {
    this.writer = new FieldWriter(field)
    this.seen = this.writer.written
    this.earlier = new EarlierText(this.seen)
    const proxy = this.proxy = this.createProxy()
    proxy.value = this.seen
    const { signal } = this.listeners
    for (const type of ['beforeinput', 'input', 'compositionstart', 'compositionend', 'keydown', 'blur']) {
      proxy.addEventListener(type, event => {
        const { inputType = '', data } = event as InputEvent
        this.log(`own field ${type} ${inputType}, data ${data?.length ?? 'none'}, value ${proxy.value.length}`)
      }, { signal })
    }
    proxy.addEventListener('input', () => this.poll(), { signal })
    // The final value may arrive together with the end of the focus.
    proxy.addEventListener('blur', () => setTimeout(() => this.close(), 300), { signal })
  }

  private createProxy() {
    const proxy = this.document.createElement(
      this.field.localName === 'textarea' ? 'textarea' : 'input',
    ) as HTMLInputElement
    if (proxy.localName === 'input') proxy.type = 'text'
    proxy.autocomplete = 'off'
    proxy.setAttribute(OWN_UI, '')
    proxy.setAttribute('aria-hidden', 'true')
    // It has to be inside the viewport, or the page scrolls to it.
    proxy.style.cssText =
      'position:fixed;left:8px;top:8px;width:200px;height:32px;font-size:16px;opacity:.01;z-index:-1'
    return proxy
  }

  /** Opens the keyboard. */
  focus() {
    if (!this.open) return
    this.document.body.append(this.proxy)
    this.proxy.focus()
    this.log(`keyboard requested, ${this.focusState()}`)
  }

  private focusState() {
    const active = nativeActive(this.document)
    return `focus on ${active === this.proxy ? 'own field' : active?.localName ?? 'nothing'}, page ${this.document.hasFocus() ? 'focused' : 'not focused'}`
  }

  /** Tells the page that its field is being edited. */
  announce() {
    if (this.open) this.writer.announce(this.proxy)
  }

  /** The keyboard came to the front, or left it. */
  setShown(shown: boolean) {
    if (!this.open || !this.proxy.isConnected) return
    if (shown) {
      this.shownAt ??= performance.now()
      this.log(`keyboard in front, ${this.focusState()}`)
    } else if (this.shownAt !== null) {
      this.shownAt = null
      this.log(`keyboard left, ${this.focusState()}`)
      // A page without window focus gets no blur event.
      setTimeout(() => {
        if (this.shownAt === null) this.close()
      }, 600)
    }
  }

  /** Called every frame: the value may change without an event. */
  poll() {
    if (!this.open) return
    if (!this.field.isConnected) {
      this.close()
      return
    }
    const { value } = this.proxy
    if (value !== this.seen) {
      this.seen = value
      if (!this.received) this.listenForEnter()
      this.received = true
      this.log(`keyboard text, length ${value.length}`)
      // Without page focus Chromium lets a keyboard erase but not insert: the
      // text it wanted to replace would be lost.
      if (value === '' && !this.document.hasFocus()) this.log('erasing without page focus ignored')
      else this.write(this.earlier.complete(value, performance.now()))
    }
    const now = this.writer.read()
    if (now === this.writer.written) return
    // The page changed the text itself, e.g. cleared a sent message.
    this.writer.written = this.seen = this.proxy.value = now
    this.earlier = new EarlierText(now)
  }

  /** Physical keyboards send keys, unlike the headset's. */
  private listenForEnter() {
    this.proxy.addEventListener('keydown', event => {
      if (event.key === 'Enter' && this.field.localName === 'input') this.submit()
    }, { signal: this.listeners.signal })
  }

  private write(text: string) {
    const { maxLength } = this.field
    const value = maxLength !== undefined && maxLength >= 0 ? text.slice(0, maxLength) : text
    this.writer.write(value, 'insertText', value)
  }

  private submit() {
    this.poll()
    if (this.writer.key('keydown', 'Enter')) this.writer.submit()
    this.writer.key('keyup', 'Enter')
  }

  close() {
    if (!this.open) return
    if (this.field.isConnected) this.poll()
    // `poll` closes by itself when the field is gone.
    if (!this.open) return
    this.open = false
    this.listeners.abort()
    this.log(`own field at the end, value ${this.proxy.value.length}`)
    this.proxy.remove()
    this.writer.leave()
    this.log(`keyboard closed, ${this.received ? 'text received' : 'no text'}`)
    this.onClose()
  }
}
