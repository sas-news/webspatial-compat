import { describe, expect, it, vi } from 'vitest'
import { trackSessionFrames } from '../src/spatial/frame-tracking'
import { FakeSession } from './helpers'

type FrameCallback = (time: number, frame: XRFrame) => void

describe('Three private XR frame tracking', () => {
  it('cancels tracked ids and rejects late requests on the session itself', async () => {
    let nextId = 40
    const session = Object.assign(new FakeSession(), {
      requestAnimationFrame: vi.fn((_callback: FrameCallback) => ++nextId),
      cancelAnimationFrame: vi.fn((_id: number) => undefined),
    })
    const originalRequest = session.requestAnimationFrame
    const originalCancel = session.cancelAnimationFrame
    let disposed = false
    const tracking = trackSessionFrames(session, () => disposed)
    expect(tracking).not.toBeNull()

    const firstId = session.requestAnimationFrame(vi.fn())
    expect(firstId).toBe(41)
    expect(originalRequest).toHaveBeenCalledTimes(1)

    disposed = true
    tracking!.cancelAll()
    expect(originalCancel).toHaveBeenCalledWith(41)

    const lateId = session.requestAnimationFrame(vi.fn())
    expect(lateId).toBe(-1)
    expect(originalRequest).toHaveBeenCalledTimes(1)

    await session.end()
    expect(session.end).toHaveBeenCalledTimes(1)
  })

  it('continues cancelling remaining ids after one cancellation fails', () => {
    let nextId = 0
    const session = Object.assign(new FakeSession(), {
      requestAnimationFrame: vi.fn((_callback: FrameCallback) => ++nextId),
      cancelAnimationFrame: vi.fn((id: number) => {
        if (id === 1) throw new Error('cancel failed')
      }),
    })
    const originalCancel = session.cancelAnimationFrame
    const tracking = trackSessionFrames(session, () => false)!
    session.requestAnimationFrame(vi.fn())
    session.requestAnimationFrame(vi.fn())

    expect(() => tracking.cancelAll()).toThrow('cancel failed')
    expect(originalCancel).toHaveBeenCalledTimes(2)
    expect(originalCancel).toHaveBeenNthCalledWith(1, 1)
    expect(originalCancel).toHaveBeenNthCalledWith(2, 2)
  })

  it('returns null when the session has no frame methods', () => {
    expect(trackSessionFrames(new FakeSession(), () => false)).toBeNull()
  })
})
