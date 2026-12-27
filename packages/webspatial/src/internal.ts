import type {
  CompatibilityRealm,
  SpatialCompatRuntimeHandle,
  SpatialCompatRuntimeModule,
  SpatialCompatXRSession,
} from './types'

export type XRSessionLike = SpatialCompatXRSession
export type WebXrRuntimeHandle = SpatialCompatRuntimeHandle
export type WebXrRuntimeModule = SpatialCompatRuntimeModule

export interface XRSystemLike {
  isSessionSupported(mode: 'immersive-vr' | 'immersive-ar'): Promise<boolean>
  requestSession(
    mode: 'immersive-vr' | 'immersive-ar',
    options: { optionalFeatures: string[] },
  ): Promise<XRSessionLike>
  /** Puts a button into the browser's own interface; resolves once it is pressed. */
  offerSession?(
    mode: 'immersive-vr' | 'immersive-ar',
    options: { optionalFeatures: string[] },
  ): Promise<XRSessionLike>
}

export function currentRealm(): CompatibilityRealm {
  const global = globalThis as Record<string, unknown>
  return {
    window: global.window,
    navigator: global.navigator,
    document: global.document,
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
