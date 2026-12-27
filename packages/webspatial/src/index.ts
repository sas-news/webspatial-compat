import { initialize } from './core'

/** Explicit-opt-in entry point. Importing this module has no DOM or XR side effects. */
export const SpatialCompat = Object.freeze({ initialize })

export { initialize } from './core'
export { detectXrCapabilities } from './capability'
export { detectOfficialRuntime } from './detection'
export type {
  CompatibilityRealm,
  OfficialRuntimeDecision,
  OfficialRuntimeDetectionResult,
  OfficialRuntimePlatform,
  SpatialCompatCompatibilityIssue,
  SpatialCompatController,
  SpatialCompatDiagnostics,
  SpatialCompatEndResult,
  SpatialCompatError,
  SpatialCompatErrorPhase,
  SpatialCompatInitializeOptions,
  SpatialCompatMode,
  SpatialCompatRuntimeHandle,
  SpatialCompatRuntimeModule,
  SpatialCompatSceneState,
  SpatialCompatSpatialOptions,
  SpatialCompatTuple3,
  SpatialCompatXRSession,
  SpatialCompatSnapshot,
  SpatialCompatStartResult,
  SpatialCompatStatus,
  XrCapabilityResult,
  XrCapabilityStatus,
} from './types'
