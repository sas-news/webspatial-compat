import { expect, it, vi } from 'vitest'
import {
  DESKTOP_UA,
  FakeSession,
  findByData,
  makeRealm,
} from './helpers'

const runtimeMocks = vi.hoisted(() => ({
  factory: vi.fn(),
  create: vi.fn(),
}))
const threeMocks = vi.hoisted(() => ({
  factory: vi.fn(),
}))
const htmlMeshMocks = vi.hoisted(() => ({
  factory: vi.fn(),
}))

vi.mock('three', () => {
  threeMocks.factory()
  return {}
})

vi.mock('three/addons/interactive/HTMLMesh.js', () => {
  htmlMeshMocks.factory()
  return {}
})

vi.mock('../src/runtime/webxr-runtime', () => {
  runtimeMocks.factory()
  return { createWebXrRuntime: runtimeMocks.create }
})

vi.mock('../src/spatial/spatial-runtime', () => {
  runtimeMocks.factory()
  return { createWebXrRuntime: runtimeMocks.create }
})

it('proves normal environments skip the chunk and direct click requests before its first import', async () => {
  const { SpatialCompat } = await import('../src/index')
  const normal = makeRealm({
    userAgent: DESKTOP_UA,
    xr: {
      isSessionSupported: vi.fn(() => Promise.resolve(false)),
      requestSession: vi.fn(),
    },
  })
  const normalController = await SpatialCompat.initialize({
    fallback: 'webxr',
    showEnterButton: true,
    root: normal.root,
    realm: normal.realm,
  })
  expect(normalController.capability?.status).toBe('unsupported')
  expect(findByData(normal.document, 'spatialCompatEnter')).toBeNull()
  expect(runtimeMocks.factory).not.toHaveBeenCalled()
  expect(htmlMeshMocks.factory).not.toHaveBeenCalled()

  const order: string[] = []
  const session = new FakeSession()
  const requestSession = vi.fn(() => {
    order.push('request')
    return Promise.resolve(session)
  })
  const eligible = makeRealm({
    xr: {
      isSessionSupported: vi.fn(() => Promise.resolve(true)),
      requestSession,
    },
  })
  const controller = await SpatialCompat.initialize({
    fallback: 'webxr',
    showEnterButton: true,
    root: eligible.root,
    realm: eligible.realm,
  })
  runtimeMocks.factory.mockImplementation(() => {
    order.push('import')
  })
  runtimeMocks.create.mockImplementation(() => {
    order.push('create')
    return { dispose: vi.fn() }
  })

  const button = findByData(eligible.document, 'spatialCompatEnter')
  expect(button).not.toBeNull()
  button!.click()
  expect(requestSession).toHaveBeenCalledWith('immersive-ar', {
    optionalFeatures: ['local-floor', 'hand-tracking'],
  })
  expect(order).toEqual(['request'])
  expect(runtimeMocks.factory).not.toHaveBeenCalled()
  expect(htmlMeshMocks.factory).not.toHaveBeenCalled()

  await vi.waitFor(() => {
    expect(controller.getState().status).toBe('active')
  })
  expect(order).toEqual(['request', 'import', 'create'])
})

it('evaluates neither the runtime chunk nor Three in SSR, idle, or unsupported realms', async () => {
  vi.resetModules()
  const { SpatialCompat } = await import('../src/index')

  const ssr = await SpatialCompat.initialize({ fallback: 'webxr', realm: {} })
  expect(ssr.getState()).toMatchObject({ status: 'disabled', reason: 'ssr' })

  const idle = makeRealm({
    xr: {
      isSessionSupported: vi.fn(() => Promise.resolve(true)),
      requestSession: vi.fn(),
    },
  })
  const idleController = await SpatialCompat.initialize({
    fallback: 'webxr',
    showEnterButton: true,
    root: idle.root,
    realm: idle.realm,
  })
  expect(idleController.getState().status).toBe('ready')

  const unsupported = makeRealm({
    userAgent: DESKTOP_UA,
    xr: {
      isSessionSupported: vi.fn(() => Promise.resolve(false)),
      requestSession: vi.fn(),
    },
  })
  const unsupportedController = await SpatialCompat.initialize({
    fallback: 'webxr',
    showEnterButton: true,
    root: unsupported.root,
    realm: unsupported.realm,
  })
  expect(unsupportedController.getState()).toMatchObject({
    status: 'disabled',
    reason: 'unsupported',
  })

  expect(runtimeMocks.factory).not.toHaveBeenCalled()
  expect(htmlMeshMocks.factory).not.toHaveBeenCalled()
  expect(threeMocks.factory).not.toHaveBeenCalled()
})
