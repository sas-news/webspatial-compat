import type { XRSessionLike } from '../internal'

type FrameSession = {
  requestAnimationFrame?: (callback: (time: number, frame: XRFrame) => void) => number
  cancelAnimationFrame?: (handle: number) => void
}

/**
 * Three's WebXRManager starts a private XR animation after its reference-space
 * await and has no way to stop it on dispose. Track the frames requested on the
 * session so disposal can cancel them and block late starts.
 *
 * The session itself must reach Three: `new XRWebGLLayer(session)` checks for a
 * platform object and throws a TypeError for a JavaScript Proxy. So the two
 * methods are shadowed by own properties of this session, which this package
 * requested and owns. They stay in place after disposal, to refuse late frames.
 */
export function trackSessionFrames(
  session: XRSessionLike,
  isDisposed: () => boolean,
): { cancelAll: () => void } | null {
  const frameSession = session as unknown as FrameSession
  if (
    typeof frameSession.requestAnimationFrame !== 'function' ||
    typeof frameSession.cancelAnimationFrame !== 'function'
  ) {
    return null
  }

  const requestOriginal = frameSession.requestAnimationFrame.bind(frameSession)
  const cancelOriginal = frameSession.cancelAnimationFrame.bind(frameSession)
  const frameIds = new Set<number>()

  const request = (callback: (time: number, frame: XRFrame) => void): number => {
    if (isDisposed()) return -1
    const id = requestOriginal(callback)
    frameIds.add(id)
    return id
  }
  const cancel = (id: number): void => {
    if (id === -1) return
    frameIds.delete(id)
    cancelOriginal(id)
  }
  const cancelAll = (): void => {
    let firstError: unknown
    for (const id of frameIds) {
      try {
        cancelOriginal(id)
      } catch (error) {
        firstError ??= error
      } finally {
        frameIds.delete(id)
      }
    }
    frameIds.clear()
    if (firstError) throw firstError
  }

  Object.defineProperties(session, {
    requestAnimationFrame: { value: request, configurable: true, writable: true },
    cancelAnimationFrame: { value: cancel, configurable: true, writable: true },
  })
  return { cancelAll }
}
