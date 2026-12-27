export type SpatialCompatTuple3 = [number, number, number]

export interface SpatialCompatCompatibilityIssue {
  /** Stable diagnostic code suitable for logs and tests. */
  code: string
  message: string
  /** DOM/CSS property associated with the issue, when applicable. */
  property?: string
}

/** How the page is shown the page itself in space. */
export interface SpatialCompatSpatialOptions {
  /** Metres between the viewer and a newly opened scene. Default 1.4. */
  distance?: number
  /** Enlargement relative to WebSpatial's 1360 px per metre. Default 1.6. */
  windowScale?: number
  /**
   * Texture pixels per CSS pixel. Default: 1 to 2, following the time a change of
   * the page takes to appear.
   */
  pixelRatio?: number
  /**
   * Rendered pixels relative to the headset's recommended resolution, per axis.
   * Default: 0.8 to 1.35, following the frame rate.
   */
  resolutionScale?: number
  /** Fixed foveation from 0 (sharp) to 1 (fast). Default: follows the frame rate. */
  foveation?: number
  /**
   * What to start in where the headset can show the room. Default: what the
   * visitor chose last, at first `room`. Visitors switch with the button below
   * the page.
   */
  surroundings?: 'virtual' | 'room'
  /**
   * `built-in` draws a keyboard in the scene, `system` opens the headset's. Default
   * `auto`: the headset's where the browser offers it and the page has focus,
   * without which its text does not arrive.
   */
  keyboard?: 'auto' | 'built-in' | 'system'
  /** Colour of the surrounding space. Default: chosen to contrast with the page's text. */
  background?: number
  /**
   * Keep where the visitor moved a scene, relative to the viewer, in this
   * site's localStorage. Default true.
   */
  rememberPlacement?: boolean
  /**
   * Also spatialize elements that merely declare `--xr-back` or
   * `--xr-background-material`, for sites without the JSX integration.
   * Default true.
   */
  cssDiscovery?: boolean
  /**
   * `live` shows the page as it is, with everything entered so far. `reopen` loads
   * it once more inside the session, where `Spatial.runInSpatialWeb()` and
   * `WebSpatialRuntime.supports()` say yes from the first script on. Default
   * `auto`: `reopen` when the page asked them before and was told no.
   */
  page?: 'auto' | 'live' | 'reopen'
  /** Called at once for every entry of `getDiagnostics().events`, also while leaving. */
  onEvent?: (entry: string) => void
  /** Called once per distinct difference from native behaviour that was hit. */
  onIssue?: (issue: SpatialCompatCompatibilityIssue) => void
}

export interface SpatialCompatSceneState {
  /** `window.open()` target name; empty for the page itself. */
  name: string
  url: string
  position: SpatialCompatTuple3
  /** Size chosen by the visitor with two hands; 1 at first. */
  scale: number
  visible: boolean
  /** Number of planes, including the page plane. */
  planes: number
  /** Duration of the most recent DOM capture. */
  captureMs: number
  captures: number
}

/** `vr` is a WebXR `immersive-vr` session, `mr` an `immersive-ar` one that starts with the room visible. */
export type SpatialCompatMode = 'vr' | 'mr'

/** Measurements of a session, for tuning on a headset. Contains no typed text. */
export interface SpatialCompatDiagnostics {
  seconds: number
  framesPerSecond: number
  /** Frames that took longer than 25 ms. */
  slowFrames: number
  worstFrameMs: number
  targetFrameRate: number | null
  framebuffer: [number, number] | null
  /** Rendered size of one eye at the current quality. */
  viewport: [number, number] | null
  /** Steps of the automatic quality (0 is lightest) and what they stand for. */
  quality: {
    gpu: number
    page: number
    foveation: number
    pixelRatio: number
    viewportScale: number
    /** The browser cannot change the rendered size during a session. */
    viewportFixed: boolean
  }
  /** Layout size of the page in CSS px. */
  page: [number, number]
  captures: number
  averageCaptureMs: number
  worstCaptureMs: number
  systemKeyboard: boolean | null
  /** Latest session, input and text field events. */
  events: string[]
}

export type OfficialRuntimeDecision =
  | 'ssr'
  | 'official-runtime'
  | 'inconclusive'
  | 'sdk-only'
  | 'none'

export type OfficialRuntimePlatform = 'visionos' | 'picoos' | null

export interface OfficialRuntimeDetectionResult {
  decision: OfficialRuntimeDecision
  platform: OfficialRuntimePlatform
  sdkPresent: boolean
  /** Stable, diagnostic reason codes. No official value is modified. */
  reasons: readonly string[]
}

export type XrCapabilityStatus =
  | 'ssr'
  | 'insecure-context'
  | 'webxr-unavailable'
  | 'support-error'
  | 'unsupported'
  | 'supported'

export interface XrCapabilityResult {
  mode: 'immersive-vr'
  status: XrCapabilityStatus
  secureContext: boolean
  xrAvailable: boolean
  /** True only after isSessionSupported returned a boolean. */
  supportChecked: boolean
  /** Advertised support only; this is not a requestSession guarantee. */
  supported: boolean
  eligible: boolean
  error: string | null
}

export interface SpatialCompatXRSession {
  readonly visibilityState?: string
  addEventListener(type: 'end' | 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'end' | 'visibilitychange', listener: () => void): void
  end(): Promise<void>
}

export interface SpatialCompatRuntimeHandle {
  /** Resolves after asynchronous renderer/reference-space initialization. */
  readonly ready?: Promise<void>
  getCompatibilityIssues?(): SpatialCompatCompatibilityIssue[]
  getScenes?(): SpatialCompatSceneState[]
  getDiagnostics?(): SpatialCompatDiagnostics
  /** World position of a key of the open keyboard, for automated checks. */
  locateKey?(key: string): number[] | null
  dispose(): void
}

export interface SpatialCompatRuntimeModule {
  createWebXrRuntime(
    session: SpatialCompatXRSession,
    onVisibilityChange: (visibilityState: string | null) => void,
    /** Optional DOM host for a runtime-owned canvas/container. */
    host?: HTMLElement,
    runtimeOptions?: SpatialCompatSpatialOptions,
  ): SpatialCompatRuntimeHandle
}

/** Structural realm input also makes iframe and mocked-realm evaluation explicit. */
export interface CompatibilityRealm {
  window?: unknown
  navigator?: unknown
  document?: unknown
}

export type SpatialCompatStatus =
  | 'disabled'
  | 'ready'
  | 'starting'
  | 'ending'
  | 'active'
  | 'error'
  | 'destroying'
  | 'destroyed'

export interface SpatialCompatSnapshot {
  status: SpatialCompatStatus
  reason: string | null
  error: string | null
  generation: number
  sessionOwned: boolean
  visibilityState: string | null
}

export type SpatialCompatErrorPhase =
  | 'capability'
  | 'request'
  | 'runtime-import'
  | 'end'
  | 'destroy'

export interface SpatialCompatError {
  phase: SpatialCompatErrorPhase
  message: string
  cause?: unknown
}

export type SpatialCompatStartResult =
  | { started: true; generation: number }
  | {
      started: false
      reason:
        | 'start-pending'
        | 'session-active'
        | 'not-eligible'
        | 'destroyed'
        | 'request-failed'
        | 'runtime-failed'
        | 'session-ended'
      error?: string
    }

export type SpatialCompatEndResult =
  | { endRequested: true }
  | {
      endRequested: false
      reason: 'no-session' | 'start-pending' | 'destroyed' | 'end-failed'
      error?: string
    }

export interface SpatialCompatController {
  readonly detection: OfficialRuntimeDetectionResult
  readonly capability: XrCapabilityResult | null
  getState(): SpatialCompatSnapshot
  subscribe(listener: (state: SpatialCompatSnapshot) => void): () => void
  /** Defensive copies; [] before runtime creation, or after cleanup. */
  getCompatibilityIssues(): SpatialCompatCompatibilityIssue[]
  /** Open spatial scenes; [] without an active default runtime. */
  getScenes(): SpatialCompatSceneState[]
  /** Measurements of the running session, or of the last one after it ended. */
  getDiagnostics(): SpatialCompatDiagnostics | null
  /** World position of a key of the open keyboard, for automated checks. */
  locateKey(key: string): number[] | null
  /** What this device offers of `modes`; [] when not eligible. */
  readonly modes: readonly SpatialCompatMode[]
  /**
   * Call directly from a user activation handler. Without `mode` the visitor can
   * switch between a virtual space and the room, where the device can show it.
   */
  start(options?: { mode?: SpatialCompatMode }): Promise<SpatialCompatStartResult>
  /** Requests end; owning state is cleaned by the session's end event. */
  end(): Promise<SpatialCompatEndResult>
  destroy(): Promise<void>
}

export interface SpatialCompatInitializeOptions {
  /** No fallback is enabled unless this exact opt-in is present. */
  fallback?: 'webxr'
  /** Defaults to false. The button is created only after all eligibility gates pass. */
  showEnterButton?: boolean
  /** Optional host for the independent root; existing children are never changed. */
  root?: HTMLElement
  spatial?: SpatialCompatSpatialOptions
  /** Defaults to the current global realm. Supply another realm for an iframe. */
  realm?: CompatibilityRealm
  /** Advanced adapter input. Defaults to the built-in lazy WebXR runtime import. */
  runtimeLoader?: () => Promise<SpatialCompatRuntimeModule>
  /** Text of the first button. */
  buttonLabel?: string
  /**
   * By default there is one button, and the room is switched on and off inside.
   * Naming modes gives each its own button, in this order; unsupported ones are
   * left out. The room is in grayscale on Quest 2.
   */
  modes?: readonly SpatialCompatMode[]
  onError?: (error: SpatialCompatError) => void
}
