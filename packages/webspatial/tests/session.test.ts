import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DESKTOP_UA,
  MOBILE_UA,
  QUEST_UA,
  VISION_OS_UA,
  FakeSession,
  deferred,
  findByData,
  makeRealm,
} from './helpers'
import type {
  SpatialCompatInitializeOptions,
  SpatialCompatRuntimeModule,
} from '../src/types'

const runtimeMocks = vi.hoisted(() => ({
  factory: vi.fn(),
  create: vi.fn(),
  dispose: vi.fn(),
}))

vi.mock('../src/runtime/webxr-runtime', async () => {
  await runtimeMocks.factory()
  return { createWebXrRuntime: runtimeMocks.create }
})

vi.mock('../src/spatial/spatial-runtime', async () => {
  await runtimeMocks.factory()
  return { createWebXrRuntime: runtimeMocks.create }
})

beforeEach(() => {
  vi.resetModules()
  runtimeMocks.factory.mockReset()
  runtimeMocks.create.mockReset()
  runtimeMocks.dispose.mockReset()
  runtimeMocks.create.mockImplementation(() => ({
    dispose: runtimeMocks.dispose,
  }))
})

async function loadEntry() {
  return import('../src/index')
}

async function setup(
  session = new FakeSession(),
  userAgent = QUEST_UA,
  options: SpatialCompatInitializeOptions = {},
) {
  const requestSession = vi.fn(() => Promise.resolve(session))
  const isSessionSupported = vi.fn(() => Promise.resolve(true))
  const env = makeRealm({
    userAgent,
    xr: { isSessionSupported, requestSession },
  })
  const { SpatialCompat } = await loadEntry()
  const controller = await SpatialCompat.initialize({
    ...options,
    fallback: 'webxr',
    showEnterButton: true,
    root: env.root,
    realm: env.realm,
  })
  return { controller, env, requestSession, isSessionSupported, session }
}

describe('initialization gates and UI visibility', () => {
  it('requires explicit opt-in and handles SSR without loading runtime code', async () => {
    const { SpatialCompat } = await loadEntry()
    const isSessionSupported = vi.fn(() => Promise.resolve(true))
    const env = makeRealm({ xr: { isSessionSupported } })

    const notOptedIn = await SpatialCompat.initialize({
      showEnterButton: true,
      root: env.root,
      realm: env.realm,
    })
    expect(notOptedIn.getState()).toMatchObject({
      status: 'disabled',
      reason: 'not-opted-in',
    })
    expect(isSessionSupported).not.toHaveBeenCalled()
    expect(findByData(env.document, 'spatialCompatEnter')).toBeNull()

    const ssr = await SpatialCompat.initialize({
      fallback: 'webxr',
      showEnterButton: true,
      realm: {},
    })
    expect(ssr.detection.decision).toBe('ssr')
    expect(ssr.getState()).toMatchObject({ status: 'disabled', reason: 'ssr' })
    expect(await ssr.start()).toMatchObject({
      started: false,
      reason: 'not-eligible',
    })
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
  })

  it('does nothing in an official native runtime, including no XR probe or DOM changes', async () => {
    const { SpatialCompat } = await loadEntry()
    const isSessionSupported = vi.fn(() => Promise.resolve(true))
    const requestSession = vi.fn()
    const env = makeRealm({
      userAgent: VISION_OS_UA,
      xr: { isSessionSupported, requestSession },
      windowExtras: {
        __WEBSPATIAL_REACT_SDK_ENTRY__: 'lazy',
        __webspatialCapabilities: {
          manifestVersion: 1,
          runtime: {
            type: 'visionos',
            version: '1.9.0',
            buildId: 'official',
          },
          supported: ['Model'],
        },
      },
    })
    const existing = env.document.createElement('main')
    env.document.body.appendChild(existing)

    const controller = await SpatialCompat.initialize({
      fallback: 'webxr',
      showEnterButton: true,
      root: env.root,
      realm: env.realm,
    })
    expect(controller.detection.decision).toBe('official-runtime')
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
    })
    expect(isSessionSupported).not.toHaveBeenCalled()
    expect(requestSession).not.toHaveBeenCalled()
    expect(env.document.body.children).toEqual([existing])
    expect(env.window.__WEBSPATIAL_REACT_SDK_ENTRY__).toBe('lazy')
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
  })

  it('fails closed for contradictory official signals', async () => {
    const { SpatialCompat } = await loadEntry()
    const isSessionSupported = vi.fn(() => Promise.resolve(true))
    const env = makeRealm({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) WSAppShell/1.9.0 WebSpatial/2.0.0',
      xr: { isSessionSupported },
    })
    const controller = await SpatialCompat.initialize({
      fallback: 'webxr',
      showEnterButton: true,
      root: env.root,
      realm: env.realm,
    })
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'inconclusive-official-signals',
    })
    expect(isSessionSupported).not.toHaveBeenCalled()
    expect(findByData(env.document, 'spatialCompatEnter')).toBeNull()
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
  })

  it('re-checks official evidence after the async probe and fails closed before UI creation', async () => {
    const { SpatialCompat } = await loadEntry()
    const support = deferred<boolean>()
    const isSessionSupported = vi.fn(() => support.promise)
    const requestSession = vi.fn()
    const env = makeRealm({
      xr: { isSessionSupported, requestSession },
    })

    const initializing = SpatialCompat.initialize({
      fallback: 'webxr',
      showEnterButton: true,
      root: env.root,
      realm: env.realm,
    })
    await vi.waitFor(() => expect(isSessionSupported).toHaveBeenCalled())
    env.window.webspatialBridge = { postMessage: vi.fn() }
    support.resolve(true)

    const controller = await initializing
    expect(controller.detection.decision).toBe('official-runtime')
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
    })
    expect(findByData(env.document, 'spatialCompatRoot')).toBeNull()
    expect(requestSession).not.toHaveBeenCalled()
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
  })

  it('allows SDK-only fallback through an independent root without touching official globals', async () => {
    const { SpatialCompat } = await loadEntry()
    const officialRuntime = { supports: vi.fn() }
    const env = makeRealm({
      xr: { isSessionSupported: vi.fn(() => Promise.resolve(true)) },
      windowExtras: {
        __WEBSPATIAL_REACT_SDK_ENTRY__: 'lazy',
        WebSpatialRuntime: officialRuntime,
      },
    })
    const controller = await SpatialCompat.initialize({
      fallback: 'webxr',
      showEnterButton: true,
      root: env.root,
      realm: env.realm,
    })

    expect(controller.detection.decision).toBe('sdk-only')
    expect(controller.getState().status).toBe('ready')
    expect(findByData(env.document, 'spatialCompatRoot')).not.toBeNull()
    expect(findByData(env.document, 'spatialCompatEnter')).not.toBeNull()
    expect(env.window.__WEBSPATIAL_REACT_SDK_ENTRY__).toBe('lazy')
    expect(env.window.WebSpatialRuntime).toBe(officialRuntime)
    expect(env.window.__webspatialCapabilities).toBeUndefined()
    expect(env.window.webspatialBridge).toBeUndefined()
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
  })

  it('shows no enter UI for insecure, unsupported, PC, or mobile environments and never loads the chunk', async () => {
    const { SpatialCompat } = await loadEntry()
    const cases = [
      { userAgent: QUEST_UA, secureContext: false, supported: true },
      { userAgent: QUEST_UA, secureContext: true, supported: false },
      { userAgent: DESKTOP_UA, secureContext: true, supported: false },
      { userAgent: MOBILE_UA, secureContext: true, supported: false },
    ]

    for (const testCase of cases) {
      const requestSession = vi.fn()
      const env = makeRealm({
        userAgent: testCase.userAgent,
        secureContext: testCase.secureContext,
        xr: {
          isSessionSupported: vi.fn(() =>
            Promise.resolve(testCase.supported),
          ),
          requestSession,
        },
      })
      const controller = await SpatialCompat.initialize({
        fallback: 'webxr',
        showEnterButton: true,
        root: env.root,
        realm: env.realm,
      })
      expect(controller.capability?.eligible).toBe(false)
      expect(controller.getState().status).toBe('disabled')
      expect(findByData(env.document, 'spatialCompatEnter')).toBeNull()
      expect(requestSession).not.toHaveBeenCalled()
    }
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
  })

  it('can suppress the button while retaining explicit programmatic opt-in', async () => {
    const session = new FakeSession()
    const env = makeRealm({
      xr: {
        isSessionSupported: vi.fn(() => Promise.resolve(true)),
        requestSession: vi.fn(() => Promise.resolve(session)),
      },
    })
    const { SpatialCompat } = await loadEntry()
    const controller = await SpatialCompat.initialize({
      fallback: 'webxr',
      showEnterButton: false,
      root: env.root,
      realm: env.realm,
    })
    expect(findByData(env.document, 'spatialCompatEnter')).toBeNull()
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
    expect(await controller.start()).toMatchObject({ started: true })
    expect(runtimeMocks.factory).toHaveBeenCalledTimes(1)
  })
})

describe('WebXR session lifecycle', () => {
  it('guards pending and active starts against duplicates', async () => {
    const { controller, requestSession, session } = await setup()
    const pending = deferred<FakeSession>()
    requestSession.mockImplementation(() => pending.promise)

    const first = controller.start()
    expect(await controller.start()).toMatchObject({
      started: false,
      reason: 'start-pending',
    })
    expect(requestSession).toHaveBeenCalledTimes(1)

    pending.resolve(session)
    expect(await first).toMatchObject({ started: true, generation: 1 })
    expect(await controller.start()).toMatchObject({
      started: false,
      reason: 'session-active',
    })
    expect(requestSession).toHaveBeenCalledTimes(1)
  })

  it('separates advertised support from request success and permits retry after request failure', async () => {
    const { controller, env, requestSession, session } = await setup()
    requestSession.mockRejectedValueOnce(new Error('user denied'))

    expect(await controller.start()).toMatchObject({
      started: false,
      reason: 'request-failed',
      error: 'user denied',
    })
    expect(controller.capability).toMatchObject({
      supported: true,
      eligible: true,
    })
    expect(controller.getState()).toMatchObject({
      status: 'error',
      reason: 'request-failed',
      sessionOwned: false,
    })
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
    expect(findByData(env.document, 'spatialCompatEnter')?.textContent).toBe(
      'Retry VR',
    )

    requestSession.mockResolvedValueOnce(session)
    expect(await controller.start()).toMatchObject({
      started: true,
      generation: 2,
    })
  })

  it('cleans up only from the session end event and disposes the lazy runtime', async () => {
    const { controller, session } = await setup()
    await controller.start()
    expect(session.listenerCount('end')).toBe(1)

    expect(await controller.end()).toEqual({ endRequested: true })
    expect(controller.getState().status).toBe('ending')
    expect(runtimeMocks.dispose).not.toHaveBeenCalled()

    session.emitEnd()
    expect(controller.getState()).toMatchObject({
      status: 'ready',
      reason: 'session-ended',
      sessionOwned: false,
      visibilityState: null,
    })
    expect(session.listenerCount('end')).toBe(0)
    expect(runtimeMocks.dispose).toHaveBeenCalledTimes(1)
  })

  it('surfaces end errors, retains ownership, and allows a later end', async () => {
    const { controller, session } = await setup()
    await controller.start()
    session.end.mockRejectedValueOnce(new Error('end denied'))

    expect(await controller.end()).toMatchObject({
      endRequested: false,
      reason: 'end-failed',
      error: 'end denied',
    })
    expect(controller.getState()).toMatchObject({
      status: 'error',
      reason: 'end-failed',
      sessionOwned: true,
    })

    session.end.mockImplementationOnce(() => Promise.resolve())
    expect(await controller.end()).toEqual({ endRequested: true })
    session.emitEnd()
    expect(controller.getState()).toMatchObject({
      status: 'ready',
      reason: 'session-ended',
      sessionOwned: false,
    })
  })

  it('restarts with a new generation after end-event cleanup', async () => {
    const firstSession = new FakeSession()
    const secondSession = new FakeSession()
    const { controller, requestSession } = await setup(firstSession)
    requestSession
      .mockResolvedValueOnce(firstSession)
      .mockResolvedValueOnce(secondSession)

    expect(await controller.start()).toMatchObject({
      started: true,
      generation: 1,
    })
    await controller.end()
    firstSession.emitEnd()
    expect(controller.getState().status).toBe('ready')

    expect(await controller.start()).toMatchObject({
      started: true,
      generation: 2,
    })
    expect(requestSession).toHaveBeenCalledTimes(2)
    expect(controller.getState()).toMatchObject({
      status: 'active',
      generation: 2,
      sessionOwned: true,
    })
    expect(firstSession.listenerCount('end')).toBe(0)
    expect(secondSession.listenerCount('end')).toBe(1)
  })

  it('destroy removes UI and listeners, ends the owned session, and is idempotent', async () => {
    const { controller, env, session } = await setup()
    await controller.start()
    await controller.destroy()

    expect(session.end).toHaveBeenCalledTimes(1)
    expect(session.listenerCount('end')).toBe(0)
    expect(runtimeMocks.dispose).toHaveBeenCalledTimes(1)
    expect(findByData(env.document, 'spatialCompatRoot')).toBeNull()
    expect(controller.getState()).toMatchObject({
      status: 'destroyed',
      sessionOwned: false,
    })
    expect(await controller.start()).toMatchObject({
      started: false,
      reason: 'destroyed',
    })
    await controller.destroy()
    expect(session.end).toHaveBeenCalledTimes(1)
  })

  it('destroy invalidates a pending start and ends a late-arriving session', async () => {
    const { controller, requestSession, session } = await setup()
    const pending = deferred<FakeSession>()
    requestSession.mockImplementation(() => pending.promise)

    const starting = controller.start()
    await controller.destroy()
    pending.resolve(session)

    expect(await starting).toMatchObject({
      started: false,
      reason: 'destroyed',
    })
    expect(session.end).toHaveBeenCalledTimes(1)
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
    expect(controller.getState().status).toBe('destroyed')
  })

  it('retains a destroy owner after end rejection and retries on later destroy', async () => {
    const { controller, session } = await setup()
    await controller.start()
    session.end.mockRejectedValueOnce(new Error('destroy denied'))

    await controller.destroy()
    expect(controller.getState()).toMatchObject({
      status: 'destroyed',
      reason: 'destroy-end-failed',
      error: 'destroy denied',
      sessionOwned: true,
    })
    expect(session.end).toHaveBeenCalledTimes(1)

    session.end.mockResolvedValueOnce()
    await controller.destroy()
    expect(session.end).toHaveBeenCalledTimes(2)
    expect(controller.getState()).toMatchObject({
      status: 'destroyed',
      reason: 'destroyed',
      sessionOwned: false,
    })

    await controller.destroy()
    expect(session.end).toHaveBeenCalledTimes(2)
  })

  it('retains a late-arriving session after destroy end rejection for retry', async () => {
    const { controller, requestSession, session } = await setup()
    const pending = deferred<FakeSession>()
    requestSession.mockImplementation(() => pending.promise)

    const starting = controller.start()
    await controller.destroy()
    session.end.mockRejectedValueOnce(new Error('late end denied'))
    pending.resolve(session)

    expect(await starting).toMatchObject({
      started: false,
      reason: 'destroyed',
    })
    expect(controller.getState().reason).toBe('destroy-end-failed')
    expect(session.end).toHaveBeenCalledTimes(1)

    session.end.mockResolvedValueOnce()
    await controller.destroy()
    expect(session.end).toHaveBeenCalledTimes(2)
    expect(controller.getState().reason).toBe('destroyed')
  })

  it('re-checks official evidence at start and removes a previously created enter UI', async () => {
    const { controller, env, requestSession } = await setup()
    expect(findByData(env.document, 'spatialCompatEnter')).not.toBeNull()

    env.window.webkit = {
      messageHandlers: { bridge: { postMessage: vi.fn() } },
    }
    expect(await controller.start()).toMatchObject({
      started: false,
      reason: 'not-eligible',
    })
    expect(controller.detection.decision).toBe('official-runtime')
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
    })
    expect(findByData(env.document, 'spatialCompatRoot')).toBeNull()
    expect(requestSession).not.toHaveBeenCalled()
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
  })

  it('finalizes destroy when there is no session and when a pending request rejects', async () => {
    const ready = await setup()
    await ready.controller.destroy()
    expect(ready.controller.getState()).toMatchObject({
      status: 'destroyed',
      reason: 'destroyed',
      sessionOwned: false,
    })
    await ready.controller.destroy()

    const pendingCase = await setup()
    const pending = deferred<FakeSession>()
    pendingCase.requestSession.mockImplementation(() => pending.promise)
    const starting = pendingCase.controller.start()
    await pendingCase.controller.destroy()
    pending.reject(new Error('request cancelled'))

    expect(await starting).toMatchObject({
      started: false,
      reason: 'destroyed',
    })
    expect(pendingCase.controller.getState()).toMatchObject({
      status: 'destroyed',
      reason: 'destroyed',
      sessionOwned: false,
    })
  })

  it('shares an in-flight session end across concurrent destroy calls', async () => {
    const { controller, session } = await setup()
    await controller.start()
    const pending = deferred<void>()
    session.end.mockImplementation(() => pending.promise)

    const first = controller.destroy()
    const second = controller.destroy()
    expect(session.end).toHaveBeenCalledTimes(1)

    pending.resolve()
    await Promise.all([first, second])
    expect(controller.getState()).toMatchObject({
      status: 'destroyed',
      reason: 'destroyed',
      sessionOwned: false,
    })
  })

  it('shares one in-flight end across duplicate End and End-to-Destroy calls', async () => {
    const { controller, session } = await setup()
    await controller.start()
    const pending = deferred<void>()
    session.end.mockImplementation(() => pending.promise)

    const first = controller.end()
    const second = controller.end()
    expect(second).toBe(first)
    const destroying = controller.destroy()
    expect(session.end).toHaveBeenCalledTimes(1)

    pending.resolve()
    expect(await first).toEqual({ endRequested: true })
    expect(await second).toEqual({ endRequested: true })
    await destroying
    expect(controller.getState()).toMatchObject({
      status: 'destroyed',
      reason: 'destroyed',
      sessionOwned: false,
    })
  })

  it('reuses a settled end promise when destroy happens before the end event', async () => {
    const { controller, session } = await setup()
    await controller.start()
    session.end.mockResolvedValueOnce()

    expect(await controller.end()).toEqual({ endRequested: true })
    expect(controller.getState().status).toBe('ending')
    await controller.destroy()

    expect(session.end).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'destroyed',
      reason: 'destroyed',
      sessionOwned: false,
    })
  })

  it('ends the acquired session when official evidence arrives during requestSession', async () => {
    const { controller, env, requestSession, session } = await setup()
    const pending = deferred<FakeSession>()
    requestSession.mockImplementation(() => pending.promise)

    const starting = controller.start()
    env.window.webkit = {
      messageHandlers: { bridge: { postMessage: vi.fn() } },
    }
    pending.resolve(session)

    expect(await starting).toMatchObject({
      started: false,
      reason: 'not-eligible',
    })
    expect(controller.detection.decision).toBe('official-runtime')
    expect(session.end).toHaveBeenCalledTimes(1)
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
    expect(findByData(env.document, 'spatialCompatRoot')).toBeNull()

    session.emitEnd()
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
      sessionOwned: false,
    })
  })

  it('does not create a runtime when official evidence arrives during lazy import', async () => {
    const modulePending = deferred<SpatialCompatRuntimeModule>()
    const runtimeLoader = vi.fn(() => modulePending.promise)
    const { controller, env, requestSession, session } = await setup(
      new FakeSession(),
      QUEST_UA,
      { runtimeLoader },
    )

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(runtimeLoader).toHaveBeenCalledTimes(1)
    })
    expect(requestSession).toHaveBeenCalledTimes(1)

    // Resolve the loader only after injecting evidence. The post-load
    // revalidation must observe it before createWebXrRuntime is called.
    env.window.webkit = {
      messageHandlers: { bridge: { postMessage: vi.fn() } },
    }
    modulePending.resolve({ createWebXrRuntime: runtimeMocks.create })

    expect(await starting).toMatchObject({
      started: false,
      reason: 'not-eligible',
    })
    expect(controller.detection.decision).toBe('official-runtime')
    expect(runtimeLoader).toHaveBeenCalledTimes(1)
    expect(runtimeMocks.factory).not.toHaveBeenCalled()
    expect(runtimeMocks.create).not.toHaveBeenCalled()
    expect(session.end).toHaveBeenCalledTimes(1)

    session.emitEnd()
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
      sessionOwned: false,
    })
  })
})

describe('runtime ready lifecycle', () => {
  it('waits for ready before activation and passes the optional host', async () => {
    const pending = deferred<void>()
    const dispose = vi.fn()
    runtimeMocks.create.mockReturnValue({ ready: pending.promise, dispose })
    const { controller, env } = await setup()

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(runtimeMocks.create).toHaveBeenCalledTimes(1)
    })
    expect(runtimeMocks.create.mock.calls[0][2]).toBe(env.root)
    expect(controller.getState()).toMatchObject({
      status: 'starting',
      reason: 'runtime-ready-pending',
      sessionOwned: true,
    })

    pending.resolve()
    expect(await starting).toMatchObject({ started: true, generation: 1 })
    expect(controller.getState().status).toBe('active')
    expect(dispose).not.toHaveBeenCalled()
  })

  it('routes ready rejection through failRuntime with immediate disposal', async () => {
    const pending = deferred<void>()
    const dispose = vi.fn()
    const onError = vi.fn()
    runtimeMocks.create.mockReturnValue({ ready: pending.promise, dispose })
    const { controller, session } = await setup(
      new FakeSession(),
      QUEST_UA,
      { onError },
    )

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(runtimeMocks.create).toHaveBeenCalledTimes(1)
    })
    pending.reject(new Error('renderer initialization failed'))

    expect(await starting).toMatchObject({
      started: false,
      reason: 'runtime-failed',
      error: 'renderer initialization failed',
    })
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: 'runtime-import',
        message: 'renderer initialization failed',
      }),
    )
    expect(session.end).toHaveBeenCalledTimes(1)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'error',
      reason: 'runtime-failed',
      sessionOwned: true,
    })

    session.emitEnd()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'error',
      reason: 'runtime-failed',
      sessionOwned: false,
    })
  })

  it('destroy during ready disposes once and prevents stale activation', async () => {
    const pending = deferred<void>()
    const dispose = vi.fn()
    runtimeMocks.create.mockReturnValue({ ready: pending.promise, dispose })
    const { controller, session } = await setup()

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(runtimeMocks.create).toHaveBeenCalledTimes(1)
    })
    const destroying = controller.destroy()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(session.end).toHaveBeenCalledTimes(1)

    pending.resolve()
    expect(await starting).toMatchObject({
      started: false,
      reason: 'destroyed',
    })
    await destroying
    await controller.destroy()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(session.end).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'destroyed',
      sessionOwned: false,
    })
  })

  it('revalidates official evidence after ready and ends the acquired session', async () => {
    const pending = deferred<void>()
    const dispose = vi.fn()
    runtimeMocks.create.mockReturnValue({ ready: pending.promise, dispose })
    const { controller, env, session } = await setup()

    const starting = controller.start()
    await vi.waitFor(() => {
      expect(runtimeMocks.create).toHaveBeenCalledTimes(1)
    })
    env.window.webkit = {
      messageHandlers: { bridge: { postMessage: vi.fn() } },
    }
    pending.resolve()

    expect(await starting).toMatchObject({
      started: false,
      reason: 'not-eligible',
    })
    expect(controller.detection.decision).toBe('official-runtime')
    expect(session.end).toHaveBeenCalledTimes(1)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
      sessionOwned: true,
    })

    session.emitEnd()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(controller.getState()).toMatchObject({
      status: 'disabled',
      reason: 'official-runtime',
      sessionOwned: false,
    })
  })

  it('keeps legacy custom runtimes without ready or a host parameter working', async () => {
    const dispose = vi.fn()
    const createWebXrRuntime = vi.fn<
      SpatialCompatRuntimeModule['createWebXrRuntime']
    >((_session, _onVisibilityChange) => ({ dispose }))
    const runtimeLoader = vi.fn(() =>
      Promise.resolve({ createWebXrRuntime }),
    )
    const { controller, env, session } = await setup(
      new FakeSession(),
      QUEST_UA,
      { runtimeLoader },
    )

    expect(await controller.start()).toMatchObject({
      started: true,
      generation: 1,
    })
    expect(createWebXrRuntime).toHaveBeenCalledWith(
      session,
      expect.any(Function),
      env.root,
    )
    expect(controller.getState().status).toBe('active')
  })
})

describe('the button of the browser itself', () => {
  async function offered(options: SpatialCompatInitializeOptions = {}) {
    const offers: ReturnType<typeof deferred<FakeSession>>[] = []
    const offerSession = vi.fn(() => {
      const offer = deferred<FakeSession>()
      offers.push(offer)
      return offer.promise
    })
    const requestSession = vi.fn(() => Promise.resolve(new FakeSession()))
    const env = makeRealm({
      userAgent: QUEST_UA,
      xr: { isSessionSupported: () => Promise.resolve(true), requestSession, offerSession } as never,
    })
    const { SpatialCompat } = await loadEntry()
    const controller = await SpatialCompat.initialize({
      fallback: 'webxr', showEnterButton: true, realm: env.realm, ...options,
    })
    return { controller, offers, offerSession, requestSession }
  }

  it('starts the session it was pressed for, and is offered again afterwards', async () => {
    const { controller, offers, offerSession, requestSession } = await offered()
    expect(offerSession).toHaveBeenCalledTimes(1)
    const session = new FakeSession()
    offers[0]!.resolve(session)
    await vi.waitFor(() => expect(controller.getState().status).toBe('active'))
    expect(requestSession).not.toHaveBeenCalled()
    session.dispatch('end')
    expect(controller.getState().status).toBe('ready')
    expect(offerSession).toHaveBeenCalledTimes(2)
  })

  it('does not disturb a session that is already running', async () => {
    const { controller, offers } = await offered()
    await controller.start()
    const late = new FakeSession()
    offers[0]!.resolve(late)
    await vi.waitFor(() => expect(late.end).toHaveBeenCalled())
    expect(controller.getState().status).toBe('active')
  })

  it('is left out with the enter button', async () => {
    const { offerSession } = await offered({ showEnterButton: false })
    expect(offerSession).not.toHaveBeenCalled()
  })
})
