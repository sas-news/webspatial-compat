/**
 * Temporary, session-scoped changes to a page's window. Every hook is undone
 * when the session ends; nothing is installed for visitors who never enter VR.
 */

/**
 * Browsers may stop `window.requestAnimationFrame` while an immersive session is
 * presenting. Page animation would freeze, so stalled callbacks are run from the
 * XR frame loop instead.
 */
export function installFramePump(win: Window) {
  const request = win.requestAnimationFrame
  const cancel = win.cancelAnimationFrame
  const queue = new Map<number, { callback: FrameRequestCallback; native: number }>()
  let nextId = 1_000_000_000
  let lastNative = performance.now()
  /** Page callbacks on the stack; a pump inside one would recurse. */
  let depth = 0

  const run = (id: number, time: number) => {
    const entry = queue.get(id)
    if (!entry) return
    queue.delete(id)
    depth += 1
    try {
      entry.callback.call(win, time)
    } catch (error) {
      win.reportError?.(error)
    } finally {
      depth -= 1
    }
  }
  win.requestAnimationFrame = callback => {
    const id = (nextId += 1)
    const native = request.call(win, time => {
      lastNative = performance.now()
      run(id, time)
    })
    queue.set(id, { callback, native })
    return id
  }
  win.cancelAnimationFrame = id => {
    const entry = queue.get(id)
    if (!entry) return cancel.call(win, id)
    queue.delete(id)
    cancel.call(win, entry.native)
  }
  return {
    pump() {
      if (depth > 0 || queue.size === 0 || performance.now() - lastNative < 100) return
      const ids = [...queue.keys()]
      for (const id of ids) {
        const entry = queue.get(id)
        if (entry) cancel.call(win, entry.native)
        run(id, win.performance.now())
      }
    },
    restore() {
      // Pending callbacks stay registered natively and run once frames resume.
      win.requestAnimationFrame = request
      win.cancelAnimationFrame = cancel
    },
  }
}

export interface CaptureTarget {
  pointerId: number
  setCapture(element: Element | null): void
  hasCapture(element: Element): boolean
}

/**
 * `setPointerCapture()` throws for pointers the browser does not know, which
 * would break common drag and slider components. Only ids of XR pointers are
 * handled here; all others reach the native method.
 */
export function installPointerCapture(win: Window, pointers: readonly CaptureTarget[]) {
  const prototype = (win as unknown as typeof globalThis).Element.prototype
  const { setPointerCapture, releasePointerCapture, hasPointerCapture } = prototype
  const find = (id: number) => pointers.find(pointer => pointer.pointerId === id)
  prototype.setPointerCapture = function (id) {
    const pointer = find(id)
    if (pointer) pointer.setCapture(this)
    else setPointerCapture.call(this, id)
  }
  prototype.releasePointerCapture = function (id) {
    const pointer = find(id)
    if (pointer) pointer.setCapture(null)
    else releasePointerCapture.call(this, id)
  }
  prototype.hasPointerCapture = function (id) {
    return find(id)?.hasCapture(this) ?? hasPointerCapture.call(this, id)
  }
  return () => {
    Object.assign(prototype, { setPointerCapture, releasePointerCapture, hasPointerCapture })
  }
}

/** Routes new windows and page navigation to the scene manager. */
export function installNavigation(
  win: Window,
  open: (url: string, target: string) => Window | null,
  /** Returns true when the navigation was taken over. */
  navigate: (url: URL) => boolean,
) {
  const nativeOpen = win.open
  win.open = ((url?: string | URL, target?: string) =>
    open(url === undefined ? '' : String(url), target ?? '_blank')) as typeof win.open
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented) return
    const link = (event.target as Element | null)?.closest?.('a[href], area[href]') as
      | HTMLAnchorElement
      | null
    if (!link || link.hasAttribute('download')) return
    const url = new URL(link.href, win.document.baseURI)
    if (!/^https?:$/.test(url.protocol)) return
    const target = link.target || '_self'
    if (target !== '_self' && target !== '_top' && target !== '_parent') {
      event.preventDefault()
      open(url.href, target)
      return
    }
    const samePage =
      url.origin === win.location.origin &&
      url.pathname === win.location.pathname && url.search === win.location.search
    if (samePage && url.hash) return
    if (navigate(url)) event.preventDefault()
    else if (target !== '_self') {
      // "_top" of a scene is the scene itself, not the page that hosts it.
      event.preventDefault()
      win.location.assign(url.href)
    }
  }
  // The last listener in the bubble phase, after frameworks and routers.
  win.addEventListener('click', onClick)
  return () => {
    win.open = nativeOpen
    win.removeEventListener('click', onClick)
  }
}

/** Pages that focus a text field themselves also mean the keyboard in the scene. */
export function installTextFocus(
  win: Window,
  isTextField: (element: Element) => boolean,
  open: (field: HTMLElement) => void,
) {
  const { prototype } = (win as unknown as typeof globalThis).HTMLElement
  const { focus } = prototype
  prototype.focus = function (options) {
    if (isTextField(this)) open(this)
    else focus.call(this, options)
  }
  return () => {
    prototype.focus = focus
  }
}
