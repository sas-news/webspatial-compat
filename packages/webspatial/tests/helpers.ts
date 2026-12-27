import { vi } from 'vitest'
import type { XRSessionLike } from '../src/internal'
import type { CompatibilityRealm } from '../src/types'

export const QUEST_UA =
  'Mozilla/5.0 (X11; Linux x86_64; unknown OS0.11.0 like Quest) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 OculusBrowser/37.0 VR'
export const DESKTOP_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
export const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'
export const VISION_OS_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7; wv) AppleWebKit/605.1.15 WSAppShell/1.9.0 WebSpatial/2.0.0 Safari/537.36'
export const PICO_UA =
  'Mozilla/5.0 (X11; Linux x86_64; swan OS6.1.0 like Quest) PicoWebApp/0.7.0 PicoBrowser/1.0.0 WebSpatial/2.0.0'

type Listener = () => void

export class FakeEventTarget {
  private listeners = new Map<string, Set<Listener>>()

  addEventListener(type: string, listener: Listener) {
    const listeners = this.listeners.get(type) ?? new Set<Listener>()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener)
  }

  dispatch(type: string) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener()
  }

  listenerCount(type: string) {
    return this.listeners.get(type)?.size ?? 0
  }
}

export class FakeElement extends FakeEventTarget {
  readonly children: FakeElement[] = []
  readonly dataset: Record<string, string> = {}
  readonly style: Record<string, string> = {}
  parentNode: FakeElement | null = null
  textContent = ''
  type = ''
  title = ''
  width = 0
  height = 0

  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDocument,
  ) {
    super()
  }

  appendChild<T extends FakeElement>(child: T): T {
    child.parentNode = this
    this.children.push(child)
    return child
  }

  remove() {
    if (!this.parentNode) return
    const index = this.parentNode.children.indexOf(this)
    if (index >= 0) this.parentNode.children.splice(index, 1)
    this.parentNode = null
  }

  click() {
    this.dispatch('click')
  }
}

export class FakeDocument {
  readonly body: FakeElement

  constructor() {
    this.body = new FakeElement('body', this)
  }

  createElement(tagName: string) {
    return new FakeElement(tagName, this)
  }
}

export class FakeSession extends FakeEventTarget implements XRSessionLike {
  visibilityState = 'visible'
  end = vi.fn((): Promise<void> => Promise.resolve())

  emitEnd() {
    this.dispatch('end')
  }
}

export function validManifest(
  type: 'visionos' | 'picoos' = 'visionos',
  version = '1.9.0',
) {
  return {
    manifestVersion: 1,
    runtime: { type, version, buildId: 'test-build' },
    supported: ['Model', '-xr-back'],
  }
}

export function makeRealm({
  userAgent = QUEST_UA,
  secureContext = true,
  xr,
  windowExtras = {},
  navigatorExtras = {},
}: {
  userAgent?: string
  secureContext?: boolean
  xr?: unknown
  windowExtras?: Record<string, unknown>
  navigatorExtras?: Record<string, unknown>
} = {}) {
  const document = new FakeDocument()
  const navigator: Record<string, unknown> = {
    userAgent,
    xr,
    ...navigatorExtras,
  }
  const window: Record<string, unknown> = {
    ...windowExtras,
    document,
    navigator,
    isSecureContext: secureContext,
  }
  const realm = { window, navigator, document } as CompatibilityRealm
  return {
    realm,
    window,
    navigator,
    document,
    root: document.body as unknown as HTMLElement,
  }
}

export function findByData(
  document: FakeDocument,
  key: 'spatialCompatRoot' | 'spatialCompatEnter',
): FakeElement | null {
  function visit(element: FakeElement): FakeElement | null {
    if (element.dataset[key] !== undefined) return element
    for (const child of element.children) {
      const match = visit(child)
      if (match) return match
    }
    return null
  }
  return visit(document.body)
}

export function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
