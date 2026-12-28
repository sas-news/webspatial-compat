export type Field = HTMLElement & Partial<Pick<HTMLInputElement, 'type' | 'maxLength' | 'form'>>

/** How far the text of a one-line field is moved to keep its caret in view, in CSS px. */
export const fieldScroll = new WeakMap<Element, number>()

/** Where the text cursor is in the field being edited; painted together with the text. */
export const fieldCaret = new WeakMap<Element, number>()

/** Whether the cursor can be a letter of the field's text. Other types check or hide their text. */
export const paintsCaret = (field: Element) =>
  field.localName === 'textarea' || (
    field.localName === 'input' && /^(text|search|tel)$/.test((field as HTMLInputElement).type) &&
    !field.hasAttribute('pattern')
  )

/** The focus of the browser itself, also while a page is told something else. */
export const nativeActive = (document: Document) =>
  Object.getOwnPropertyDescriptor(
    (document.defaultView as unknown as typeof globalThis).Document.prototype, 'activeElement',
  )?.get?.call(document) as Element | null

/**
 * Edits a page's text field without giving it the browser's focus. The page sees
 * the events of ordinary typing (with `isTrusted: false`).
 */
export class FieldWriter {
  private readonly realm: typeof globalThis
  /** The field's text after the last change made here. */
  written: string
  private committed: string
  private announced = false

  constructor(readonly field: Field) {
    this.realm = field.ownerDocument.defaultView as unknown as typeof globalThis
    this.written = this.committed = this.read()
  }

  private get isRich() {
    return this.field.localName !== 'input' && this.field.localName !== 'textarea'
  }

  get multiline() {
    return this.field.localName === 'textarea' || this.isRich
  }

  read(): string {
    return (this.isRich ? this.field.textContent : (this.field as HTMLInputElement).value) ?? ''
  }

  /** Tells the page that its field is being edited. `own`: a focused field of ours. */
  announce(own?: Element) {
    if (this.announced) return
    this.announced = true
    const doc = this.field.ownerDocument
    const native = nativeActive(doc) as HTMLElement | null
    if (native && native !== doc.body && native !== own) native.blur?.()
    // Pages compare this to know which field is being edited.
    Object.defineProperty(doc, 'activeElement', { configurable: true, get: () => this.field })
    this.focusEvent('focus', false)
    this.focusEvent('focusin', true)
  }

  private focusEvent(type: string, bubbles: boolean) {
    this.field.dispatchEvent(new this.realm.FocusEvent(type, { bubbles, composed: true }))
  }

  key(type: 'keydown' | 'keyup', key: string): boolean {
    return this.field.dispatchEvent(new this.realm.KeyboardEvent(type, {
      key, ...(key === 'Enter' ? { code: 'Enter' } : {}), bubbles: true, cancelable: true, composed: true,
    }))
  }

  /** False when the page refuses the change. */
  allows(inputType: string, data: string | null): boolean {
    return this.field.dispatchEvent(new this.realm.InputEvent('beforeinput', {
      inputType, data, bubbles: true, cancelable: true, composed: true,
    }))
  }

  /** `caret`: where the page finds the text cursor. */
  write(text: string, inputType: string, data: string | null, caret?: number) {
    if (this.isRich) this.field.textContent = text
    else {
      // The prototype setter keeps React's value tracking informed of the change.
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this.field), 'value')!
        .set!.call(this.field, text)
    }
    // Number and date fields hold '' until the text is complete.
    this.written = this.read()
    if (caret !== undefined) this.select(caret)
    this.field.dispatchEvent(new this.realm.InputEvent('input', {
      inputType, data, bubbles: true, composed: true,
    }))
  }

  select(caret: number) {
    try {
      ;(this.field as HTMLInputElement).setSelectionRange?.(caret, caret)
    } catch {
      // Number, date and e-mail fields have no selection.
    }
  }

  private commit() {
    const now = this.read()
    if (now === this.committed) return
    this.committed = now
    this.field.dispatchEvent(new this.realm.Event('change', { bubbles: true }))
  }

  /** What the Enter key does in a field of one line. */
  submit() {
    this.commit()
    const { form } = this.field
    const button = form?.querySelector<HTMLElement>(
      'button:not([type=button]):not([type=reset]),input[type=submit],input[type=image]',
    )
    if (button) button.click()
    else if (form?.querySelectorAll('input:not([type=hidden])').length === 1) form.requestSubmit()
  }

  leave() {
    if (!this.announced) return
    if (this.field.isConnected) this.commit()
    Reflect.deleteProperty(this.field.ownerDocument, 'activeElement')
    this.focusEvent('blur', false)
    this.focusEvent('focusout', true)
  }
}
