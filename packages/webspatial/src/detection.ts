import { asRecord, currentRealm } from './internal'
import type {
  CompatibilityRealm,
  OfficialRuntimeDetectionResult,
  OfficialRuntimePlatform,
} from './types'

interface CapabilityManifest {
  runtime: {
    type: Exclude<OfficialRuntimePlatform, null>
    version?: string
    buildId: string
  }
}

interface PlatformSignal {
  platform: Exclude<OfficialRuntimePlatform, null>
  source: 'ua' | 'bridge' | 'manifest'
  version?: string
}

function result(
  decision: OfficialRuntimeDetectionResult['decision'],
  reasons: string[],
  platform: OfficialRuntimePlatform = null,
  sdkPresent = false,
): OfficialRuntimeDetectionResult {
  return { decision, platform, sdkPresent, reasons }
}

function parseManifest(value: unknown): CapabilityManifest | null {
  const manifest = asRecord(value)
  if (!manifest || manifest.manifestVersion !== 1) return null
  const runtime = asRecord(manifest.runtime)
  if (!runtime) return null
  if (runtime.type !== 'visionos' && runtime.type !== 'picoos') return null
  if (typeof runtime.buildId !== 'string' || !runtime.buildId.trim()) {
    return null
  }
  if (
    runtime.version !== undefined &&
    (typeof runtime.version !== 'string' || !runtime.version.trim())
  ) {
    return null
  }
  if (
    !Array.isArray(manifest.supported) ||
    manifest.supported.some(
      entry => typeof entry !== 'string' || !entry.trim(),
    )
  ) {
    return null
  }
  return {
    runtime: {
      type: runtime.type,
      ...(runtime.version === undefined
        ? {}
        : { version: runtime.version as string }),
      buildId: runtime.buildId,
    },
  }
}

function shellVersion(userAgent: string, token: 'WSAppShell' | 'PicoWebApp') {
  const expression = new RegExp(`\\b${token}\\/([\\w.-]+)`, 'i')
  const version = expression.exec(userAgent)?.[1]
  if (!version || /^(?:WS_SHELL_VERSION|undefined|null)$/i.test(version)) {
    return null
  }
  return version
}

function detect(realm: CompatibilityRealm): OfficialRuntimeDetectionResult {
  const window = asRecord(realm.window)
  const navigator = asRecord(realm.navigator) ?? asRecord(window?.navigator)
  if (!window || !navigator) return result('ssr', ['ssr'])

  const userAgent = navigator.userAgent
  if (userAgent !== undefined && typeof userAgent !== 'string') {
    return result('inconclusive', ['invalid-user-agent'])
  }
  const ua = userAgent ?? ''
  if (/Puppeteer/i.test(ua)) {
    return result('inconclusive', ['puppeteer-not-production-target'])
  }

  const reasons: string[] = []
  let contradictory = false
  let sdkPresent = false

  const reactEntry = window.__WEBSPATIAL_REACT_SDK_ENTRY__
  if (reactEntry !== undefined) {
    if (reactEntry === 'lazy' || reactEntry === 'eager') {
      sdkPresent = true
      reasons.push(`sdk:react-${reactEntry}`)
    } else {
      contradictory = true
      reasons.push('contradiction:invalid-react-sdk-entry')
    }
  }

  for (const key of [
    '__webspatialsdk__',
    'WebSpatialRuntime',
    'webSpatial',
  ]) {
    if (window[key] !== undefined) {
      sdkPresent = true
      reasons.push(`sdk:${key}`)
    }
  }
  if (/\bWebSpatial\//i.test(ua)) {
    sdkPresent = true
    reasons.push('sdk:user-agent')
  }

  const wsVersion = shellVersion(ua, 'WSAppShell')
  const picoVersion = shellVersion(ua, 'PicoWebApp')
  const hasWsToken = /\bWSAppShell\//i.test(ua)
  const hasPicoToken = /\bPicoWebApp\//i.test(ua)
  const hasMac = /Mac OS X/i.test(ua)
  const signals: PlatformSignal[] = []

  if (hasWsToken && hasPicoToken) {
    contradictory = true
    reasons.push('contradiction:multiple-shell-tokens')
  } else if (hasWsToken) {
    if (wsVersion && hasMac) {
      signals.push({ platform: 'visionos', source: 'ua', version: wsVersion })
      reasons.push('native:ua-visionos')
    } else {
      contradictory = true
      reasons.push('contradiction:wsappshell-requires-valid-version-and-macos')
    }
  } else if (hasPicoToken) {
    if (picoVersion && !hasMac) {
      signals.push({ platform: 'picoos', source: 'ua', version: picoVersion })
      reasons.push('native:ua-picoos')
    } else {
      contradictory = true
      reasons.push('contradiction:invalid-pico-ua')
    }
  } else if (/\bPicoBrowser\b/i.test(ua)) {
    contradictory = true
    reasons.push('contradiction:pico-browser-without-pico-webapp')
  }

  const webkit = asRecord(window.webkit)
  const messageHandlers = asRecord(webkit?.messageHandlers)
  const visionBridge = messageHandlers?.bridge
  const picoBridge = window.webspatialBridge
  let visionBridgeCredible = false
  let picoBridgeCredible = false

  if (visionBridge !== undefined) {
    const bridge = asRecord(visionBridge)
    if (bridge && typeof bridge.postMessage === 'function') {
      visionBridgeCredible = true
      signals.push({ platform: 'visionos', source: 'bridge' })
      reasons.push('native:bridge-visionos')
    } else {
      contradictory = true
      reasons.push('contradiction:malformed-visionos-bridge')
    }
  }
  if (picoBridge !== undefined) {
    const bridge = asRecord(picoBridge)
    if (bridge && typeof bridge.postMessage === 'function') {
      picoBridgeCredible = true
      signals.push({ platform: 'picoos', source: 'bridge' })
      reasons.push('native:bridge-picoos')
    } else {
      contradictory = true
      reasons.push('contradiction:malformed-pico-bridge')
    }
  }
  if (visionBridgeCredible && picoBridgeCredible) {
    contradictory = true
    reasons.push('contradiction:multiple-native-bridges')
  }

  const manifestValue = window.__webspatialCapabilities
  const manifest =
    manifestValue === undefined ? null : parseManifest(manifestValue)
  if (manifestValue !== undefined && !manifest) {
    contradictory = true
    reasons.push('contradiction:invalid-capability-manifest')
  }
  if (manifest) {
    signals.push({
      platform: manifest.runtime.type,
      source: 'manifest',
      version: manifest.runtime.version,
    })
    reasons.push(`native:manifest-${manifest.runtime.type}`)
  }

  const platforms = new Set(signals.map(signal => signal.platform))
  if (platforms.size > 1) {
    contradictory = true
    reasons.push('contradiction:runtime-platform-mismatch')
  }

  const uaSignal = signals.find(signal => signal.source === 'ua')
  const bridgeSignal = signals.find(signal => signal.source === 'bridge')
  const manifestSignal = signals.find(signal => signal.source === 'manifest')
  if (manifestSignal && !uaSignal && !bridgeSignal) {
    contradictory = true
    reasons.push('contradiction:uncorroborated-capability-manifest')
  }
  if (
    uaSignal?.version &&
    manifestSignal?.version &&
    uaSignal.version !== manifestSignal.version
  ) {
    contradictory = true
    reasons.push('contradiction:shell-manifest-version-mismatch')
  }

  const platform = platforms.size === 1 ? [...platforms][0] ?? null : null
  const hasPositiveNativeEvidence = Boolean(uaSignal || bridgeSignal)
  if (contradictory) {
    return result('inconclusive', reasons, null, sdkPresent)
  }
  if (hasPositiveNativeEvidence && platform) {
    return result('official-runtime', reasons, platform, sdkPresent)
  }
  if (sdkPresent) return result('sdk-only', reasons, null, true)
  return result('none', ['no-official-evidence'])
}

/** Read-only, uncached, and evaluated independently for each supplied realm. */
export function detectOfficialRuntime(
  realm: CompatibilityRealm = currentRealm(),
): OfficialRuntimeDetectionResult {
  try {
    return detect(realm)
  } catch (error) {
    return result('inconclusive', [
      'contradiction:detection-read-failed',
      error instanceof Error ? error.message : String(error),
    ])
  }
}
