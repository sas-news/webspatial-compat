import { describe, expect, it, vi } from 'vitest'
import { detectXrCapabilities } from '../src/capability'
import { detectOfficialRuntime } from '../src/detection'
import {
  DESKTOP_UA,
  MOBILE_UA,
  PICO_UA,
  QUEST_UA,
  VISION_OS_UA,
  makeRealm,
  validManifest,
} from './helpers'

describe('official runtime detection', () => {
  it('is a no-op for SSR', () => {
    expect(detectOfficialRuntime({})).toMatchObject({
      decision: 'ssr',
      platform: null,
      sdkPresent: false,
    })
  })

  it('accepts WSAppShell plus Mac OS X as positive native evidence', () => {
    const { realm, window, navigator } = makeRealm({
      userAgent: VISION_OS_UA,
      windowExtras: {
        __WEBSPATIAL_REACT_SDK_ENTRY__: 'lazy',
      },
    })
    Object.freeze(navigator)
    Object.freeze(window)

    expect(detectOfficialRuntime(realm)).toMatchObject({
      decision: 'official-runtime',
      platform: 'visionos',
      sdkPresent: true,
    })
    expect(window.__WEBSPATIAL_REACT_SDK_ENTRY__).toBe('lazy')
  })

  it('accepts PicoWebApp and a credible native bridge', () => {
    expect(
      detectOfficialRuntime(makeRealm({ userAgent: PICO_UA }).realm),
    ).toMatchObject({ decision: 'official-runtime', platform: 'picoos' })

    const bridgeRealm = makeRealm({
      windowExtras: {
        webspatialBridge: { postMessage: vi.fn() },
      },
    })
    expect(detectOfficialRuntime(bridgeRealm.realm)).toMatchObject({
      decision: 'official-runtime',
      platform: 'picoos',
    })
  })

  it('requires a valid manifest to agree with UA or bridge evidence', () => {
    const consistent = makeRealm({
      userAgent: VISION_OS_UA,
      windowExtras: {
        __webspatialCapabilities: validManifest('visionos', '1.9.0'),
        webkit: {
          messageHandlers: { bridge: { postMessage: vi.fn() } },
        },
      },
    })
    expect(detectOfficialRuntime(consistent.realm).decision).toBe(
      'official-runtime',
    )

    const uncorroborated = makeRealm({
      windowExtras: {
        __webspatialCapabilities: validManifest(),
      },
    })
    expect(detectOfficialRuntime(uncorroborated.realm).decision).toBe(
      'inconclusive',
    )

    const wrongPlatform = makeRealm({
      userAgent: VISION_OS_UA,
      windowExtras: {
        __webspatialCapabilities: validManifest('picoos', '0.7.0'),
      },
    })
    expect(detectOfficialRuntime(wrongPlatform.realm).decision).toBe(
      'inconclusive',
    )

    const wrongVersion = makeRealm({
      userAgent: VISION_OS_UA,
      windowExtras: {
        __webspatialCapabilities: validManifest('visionos', '1.8.0'),
      },
    })
    expect(detectOfficialRuntime(wrongVersion.realm).decision).toBe(
      'inconclusive',
    )
  })

  it('fails closed for contradictory or malformed official signals', () => {
    const incompleteShell = makeRealm({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) WSAppShell/1.9.0 WebSpatial/2.0.0',
    })
    expect(detectOfficialRuntime(incompleteShell.realm).decision).toBe(
      'inconclusive',
    )

    const malformedManifest = makeRealm({
      userAgent: VISION_OS_UA,
      windowExtras: { __webspatialCapabilities: { manifestVersion: 2 } },
    })
    expect(detectOfficialRuntime(malformedManifest.realm).decision).toBe(
      'inconclusive',
    )

    const malformedBridge = makeRealm({
      windowExtras: { webspatialBridge: { postMessage: true } },
    })
    expect(detectOfficialRuntime(malformedBridge.realm).decision).toBe(
      'inconclusive',
    )
  })

  it('distinguishes SDK-only evidence from native runtime evidence', () => {
    const react = makeRealm({
      windowExtras: { __WEBSPATIAL_REACT_SDK_ENTRY__: 'eager' },
    })
    expect(detectOfficialRuntime(react.realm)).toMatchObject({
      decision: 'sdk-only',
      sdkPresent: true,
      platform: null,
    })

    const core = makeRealm({
      windowExtras: { WebSpatialRuntime: { supports: vi.fn() } },
    })
    expect(detectOfficialRuntime(core.realm).decision).toBe('sdk-only')
    expect(core.window.WebSpatialRuntime).toEqual({ supports: expect.any(Function) })
  })

  it('never targets Puppeteer as a production fallback', () => {
    const puppeteer = makeRealm({
      userAgent: `${VISION_OS_UA} Puppeteer`,
    })
    expect(detectOfficialRuntime(puppeteer.realm)).toMatchObject({
      decision: 'inconclusive',
      reasons: expect.arrayContaining(['puppeteer-not-production-target']),
    })
  })

  it('evaluates each realm independently without a module-level cache', () => {
    const official = makeRealm({ userAgent: VISION_OS_UA })
    const ordinary = makeRealm()
    expect(detectOfficialRuntime(official.realm).decision).toBe(
      'official-runtime',
    )
    expect(detectOfficialRuntime(ordinary.realm).decision).toBe('none')

    ordinary.window.__WEBSPATIAL_REACT_SDK_ENTRY__ = 'lazy'
    expect(detectOfficialRuntime(ordinary.realm).decision).toBe('sdk-only')
    expect(detectOfficialRuntime(official.realm).decision).toBe(
      'official-runtime',
    )
  })
})

describe('async XR capability detection', () => {
  it('handles SSR and insecure contexts without probing XR', async () => {
    expect(await detectXrCapabilities({})).toMatchObject({ status: 'ssr' })
    const isSessionSupported = vi.fn(() => Promise.resolve(true))
    const insecure = makeRealm({
      secureContext: false,
      xr: { isSessionSupported },
    })
    expect(await detectXrCapabilities(insecure.realm)).toMatchObject({
      status: 'insecure-context',
      secureContext: false,
      eligible: false,
    })
    expect(isSessionSupported).not.toHaveBeenCalled()
  })

  it('handles missing WebXR, support true, and support false', async () => {
    const missing = makeRealm()
    expect(await detectXrCapabilities(missing.realm)).toMatchObject({
      status: 'webxr-unavailable',
      xrAvailable: false,
    })

    const supportedXr = {
      isSessionSupported: vi.fn(() => Promise.resolve(true)),
    }
    const supported = makeRealm({ xr: supportedXr })
    expect(await detectXrCapabilities(supported.realm)).toMatchObject({
      status: 'supported',
      secureContext: true,
      xrAvailable: true,
      supportChecked: true,
      supported: true,
      eligible: true,
    })
    expect(supportedXr.isSessionSupported).toHaveBeenCalledWith('immersive-vr')

    const unsupported = makeRealm({
      xr: { isSessionSupported: vi.fn(() => Promise.resolve(false)) },
    })
    expect(await detectXrCapabilities(unsupported.realm)).toMatchObject({
      status: 'unsupported',
      supportChecked: true,
      supported: false,
      eligible: false,
    })
  })

  it('contains support errors and invalid support values', async () => {
    const rejected = makeRealm({
      xr: {
        isSessionSupported: vi.fn(() => Promise.reject(new Error('denied'))),
      },
    })
    expect(await detectXrCapabilities(rejected.realm)).toMatchObject({
      status: 'support-error',
      supportChecked: false,
      error: 'denied',
      eligible: false,
    })

    const invalid = makeRealm({
      xr: { isSessionSupported: vi.fn(() => Promise.resolve('yes')) },
    })
    expect(await detectXrCapabilities(invalid.realm)).toMatchObject({
      status: 'support-error',
      supportChecked: true,
      eligible: false,
    })
  })

  it('uses runtime capability instead of blocking desktop or mobile UAs', async () => {
    for (const userAgent of [DESKTOP_UA, MOBILE_UA, QUEST_UA]) {
      const supported = makeRealm({
        userAgent,
        xr: { isSessionSupported: vi.fn(() => Promise.resolve(true)) },
      })
      expect(await detectXrCapabilities(supported.realm)).toMatchObject({
        status: 'supported',
        supported: true,
        eligible: true,
      })

      const unsupported = makeRealm({
        userAgent,
        xr: { isSessionSupported: vi.fn(() => Promise.resolve(false)) },
      })
      expect(await detectXrCapabilities(unsupported.realm)).toMatchObject({
        status: 'unsupported',
        supported: false,
        eligible: false,
      })
    }
  })
})
