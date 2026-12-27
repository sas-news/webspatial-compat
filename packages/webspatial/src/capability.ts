import { asRecord, currentRealm, errorMessage } from './internal'
import type { XRSystemLike } from './internal'
import type {
  CompatibilityRealm,
  XrCapabilityResult,
  XrCapabilityStatus,
} from './types'

function capability(
  status: XrCapabilityStatus,
  values: Partial<XrCapabilityResult> = {},
): XrCapabilityResult {
  return {
    mode: 'immersive-vr',
    status,
    secureContext: false,
    xrAvailable: false,
    supportChecked: false,
    supported: false,
    eligible: false,
    error: null,
    ...values,
  }
}

export async function detectXrCapabilities(
  realm: CompatibilityRealm = currentRealm(),
): Promise<XrCapabilityResult> {
  const window = asRecord(realm.window)
  const navigator = asRecord(realm.navigator) ?? asRecord(window?.navigator)
  if (!window || !navigator) return capability('ssr')

  const secureContext = window.isSecureContext === true
  if (!secureContext) return capability('insecure-context')

  const xrValue = navigator.xr
  const xr = asRecord(xrValue) as unknown as XRSystemLike | null
  if (!xr) return capability('webxr-unavailable', { secureContext: true })

  const base = { secureContext: true, xrAvailable: true }
  if (typeof xr.isSessionSupported !== 'function') {
    return capability('support-error', {
      ...base,
      error: 'navigator.xr.isSessionSupported is not a function',
    })
  }

  try {
    const supported = await xr.isSessionSupported.call(xr, 'immersive-vr')
    if (typeof supported !== 'boolean') {
      return capability('support-error', {
        ...base,
        supportChecked: true,
        error: 'isSessionSupported returned a non-boolean value',
      })
    }

    if (!supported) {
      return capability('unsupported', {
        ...base,
        supportChecked: true,
        supported: false,
      })
    }
    return capability('supported', {
      ...base,
      supportChecked: true,
      supported: true,
      eligible: true,
    })
  } catch (error) {
    return capability('support-error', {
      ...base,
      error: errorMessage(error),
    })
  }
}
