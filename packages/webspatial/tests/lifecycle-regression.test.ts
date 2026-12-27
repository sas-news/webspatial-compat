import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSession, deferred, makeRealm } from './helpers'
import type { SpatialCompatRuntimeHandle } from '../src/types'

beforeEach(() => {
  vi.resetModules()
})

async function setupWithRuntime(handle: SpatialCompatRuntimeHandle) {
  const session = new FakeSession()
  const env = makeRealm({
    xr: {
      isSessionSupported: vi.fn(() => Promise.resolve(true)),
      requestSession: vi.fn(() => Promise.resolve(session)),
    },
  })
  const createWebXrRuntime = vi.fn(() => handle)
  const runtimeLoader = vi.fn(() =>
    Promise.resolve({ createWebXrRuntime }),
  )
  const { SpatialCompat } = await import('../src/index')
  const controller = await SpatialCompat.initialize({
    fallback: 'webxr',
    showEnterButton: true,
    root: env.root,
    realm: env.realm,
    runtimeLoader,
  })
  return { controller, env, session, createWebXrRuntime }
}

describe('ready and official-evidence lifecycle regressions', () => {
  it('handles ready rejection after an end request and disposes immediately', async () => {
    const pending = deferred<void>()
    const dispose = vi.fn()
    const { controller, session } = await setupWithRuntime({
      ready: pending.promise,
      dispose,
    })

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(controller.getState().reason).toBe('runtime-ready-pending')
    })
    await controller.end()
    pending.reject(new Error('ready failed after end request'))

    expect(await starting).toMatchObject({
      started: false,
      reason: 'runtime-failed',
      error: 'ready failed after end request',
    })
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(session.end).toHaveBeenCalledTimes(1)
  })

  it('revalidates official evidence after ready even when end was requested', async () => {
    const pending = deferred<void>()
    const dispose = vi.fn()
    const { controller, env, session } = await setupWithRuntime({
      ready: pending.promise,
      dispose,
    })

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(controller.getState().reason).toBe('runtime-ready-pending')
    })
    await controller.end()
    env.window.webkit = {
      messageHandlers: { bridge: { postMessage: vi.fn() } },
    }
    pending.resolve()

    expect(await starting).toMatchObject({
      started: false,
      reason: 'not-eligible',
    })
    expect(controller.detection.decision).toBe('official-runtime')
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
    })

    session.emitEnd()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
      sessionOwned: false,
    })
  })

  it('disposes before end when official evidence arrives and end rejects', async () => {
    const pending = deferred<void>()
    const dispose = vi.fn()
    const { controller, env, session } = await setupWithRuntime({
      ready: pending.promise,
      dispose,
    })

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(controller.getState().reason).toBe('runtime-ready-pending')
    })
    session.end.mockRejectedValueOnce(new Error('end denied'))
    env.window.webkit = {
      messageHandlers: { bridge: { postMessage: vi.fn() } },
    }
    pending.resolve()

    expect(await starting).toMatchObject({
      started: false,
      reason: 'not-eligible',
    })
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
      sessionOwned: true,
    })
    expect(session.end).toHaveBeenCalledTimes(1)

    session.end.mockResolvedValueOnce()
    await controller.destroy()
    expect(session.end).toHaveBeenCalledTimes(2)
    expect(controller.getState().status).toBe('destroyed')
  })

  it('revalidates official evidence during an externally emitted end event', async () => {
    const dispose = vi.fn()
    const { controller, env, session } = await setupWithRuntime({ dispose })
    expect(await controller.start()).toMatchObject({ started: true })

    env.window.webkit = {
      messageHandlers: { bridge: { postMessage: vi.fn() } },
    }
    session.emitEnd()

    expect(controller.detection.decision).toBe('official-runtime')
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
      sessionOwned: false,
    })
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('disposes a failed runtime before the end event and only once', async () => {
    const pending = deferred<void>()
    const dispose = vi.fn()
    const { controller, session } = await setupWithRuntime({
      ready: pending.promise,
      dispose,
    })

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(controller.getState().reason).toBe('runtime-ready-pending')
    })
    pending.reject(new Error('renderer failed'))

    expect(await starting).toMatchObject({
      started: false,
      reason: 'runtime-failed',
    })
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState().sessionOwned).toBe(true)

    session.emitEnd()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState().sessionOwned).toBe(false)
  })
})
