import { detectXrCapabilities } from './capability'
import { detectOfficialRuntime } from './detection'
import {
  asRecord,
  currentRealm,
  errorMessage,
} from './internal'
import { MODE_TEXT, installButtonStyle } from './enter-buttons'
import { isEmbeddedScene } from './spatial/registry'
import type {
  WebXrRuntimeHandle,
  WebXrRuntimeModule,
  XRSessionLike,
  XRSystemLike,
} from './internal'
import type {
  CompatibilityRealm,
  SpatialCompatCompatibilityIssue,
  OfficialRuntimeDetectionResult,
  SpatialCompatController,
  SpatialCompatEndResult,
  SpatialCompatErrorPhase,
  SpatialCompatDiagnostics,
  SpatialCompatInitializeOptions,
  SpatialCompatMode,
  SpatialCompatSnapshot,
  SpatialCompatStartResult,
  SpatialCompatStatus,
  XrCapabilityResult,
} from './types'

interface Attempt {
  generation: number
  session: XRSessionLike | null
  runtime: WebXrRuntimeHandle | null
  endListener: (() => void) | null
  endRequested: boolean
  /** The visitor asked for the room itself, not for either surroundings. */
  showRoom: boolean
  endPromise: Promise<SpatialCompatEndResult> | null
  terminalFailure: { reason: 'runtime-failed'; error: string } | null
}

interface ControllerOptions {
  realm: CompatibilityRealm
  detection: OfficialRuntimeDetectionResult
  capability: XrCapabilityResult | null
  modes: SpatialCompatMode[]
  eligible: boolean
  disabledReason: string
  xr: XRSystemLike | null
  runtimeLoader: (() => Promise<WebXrRuntimeModule>) | null
  initializeOptions: SpatialCompatInitializeOptions
}

function copyCompatibilityIssues(
  issues: readonly SpatialCompatCompatibilityIssue[],
): SpatialCompatCompatibilityIssue[] {
  return issues.map(issue => ({ ...issue }))
}

function disabledResult(
  detection: OfficialRuntimeDetectionResult,
  reason: string,
  realm: CompatibilityRealm,
  options: SpatialCompatInitializeOptions,
): SpatialCompatController {
  return createController({
    realm,
    detection,
    capability: null,
    modes: [],
    eligible: false,
    disabledReason: reason,
    xr: null,
    runtimeLoader: null,
    initializeOptions: options,
  })
}

/** Phones offer AR alone; `mr` is an addition to a headset's VR, not a substitute. */
async function supportedModes(
  realm: CompatibilityRealm,
  options: SpatialCompatInitializeOptions,
  eligible: boolean,
): Promise<SpatialCompatMode[]> {
  if (!eligible) return []
  const wanted = options.modes ?? ['vr', 'mr']
  if (!wanted.includes('mr')) return ['vr']
  const navigator = asRecord(realm.navigator) ?? asRecord(asRecord(realm.window)?.navigator)
  let mr = false
  try {
    const xr = navigator?.xr as XRSystemLike
    mr = (await xr.isSessionSupported('immersive-ar')) === true
  } catch {
    // Not offered.
  }
  const modes = [...new Set(wanted)].filter(mode => mode === 'vr' || (mode === 'mr' && mr))
  return modes.length ? modes : ['vr']
}

const SESSION_MODES = { vr: 'immersive-vr', mr: 'immersive-ar' } as const
const SESSION_FEATURES = { optionalFeatures: ['local-floor', 'hand-tracking'] }

export async function initialize(
  options: SpatialCompatInitializeOptions = {},
): Promise<SpatialCompatController> {
  const realm = options.realm ?? currentRealm()
  let detection = detectOfficialRuntime(realm)

  if (options.fallback !== 'webxr') {
    return disabledResult(detection, 'not-opted-in', realm, options)
  }
  if (detection.decision === 'ssr') {
    return disabledResult(detection, 'ssr', realm, options)
  }
  if (detection.decision === 'official-runtime') {
    return disabledResult(detection, 'official-runtime', realm, options)
  }
  // This page is itself shown as a scene; the hosting page owns the session.
  if (isEmbeddedScene(realm.window)) {
    return disabledResult(detection, 'embedded-scene', realm, options)
  }
  if (detection.decision === 'inconclusive') {
    return disabledResult(detection, 'inconclusive-official-signals', realm, options)
  }

  const capability = await detectXrCapabilities(realm)
  const modes = await supportedModes(realm, options, capability.eligible)
  // Native injection or SDK boot may finish during the async probe. Re-check
  // before creating any root so late positive/contradictory evidence fails closed.
  detection = detectOfficialRuntime(realm)
  if (detection.decision === 'ssr') {
    return disabledResult(detection, 'ssr', realm, options)
  }
  if (detection.decision === 'official-runtime') {
    return disabledResult(detection, 'official-runtime', realm, options)
  }
  if (detection.decision === 'inconclusive') {
    return disabledResult(detection, 'inconclusive-official-signals', realm, options)
  }
  if (capability.error) {
    try {
      options.onError?.({
        phase: 'capability',
        message: capability.error,
      })
    } catch {
      // Consumer callbacks must not change the fail-closed lifecycle.
    }
  }

  const navigator = asRecord(realm.navigator) ??
    asRecord(asRecord(realm.window)?.navigator)
  const xr = capability.eligible
    ? (asRecord(navigator?.xr) as unknown as XRSystemLike | null)
    : null

  return createController({
    realm,
    detection,
    capability,
    modes,
    eligible: capability.eligible && xr !== null,
    disabledReason: capability.status,
    xr,
    runtimeLoader: options.runtimeLoader ?? null,
    initializeOptions: options,
  })
}

function createController({
  realm,
  detection,
  capability,
  eligible,
  disabledReason,
  xr,
  runtimeLoader,
  initializeOptions: options,
  modes,
}: ControllerOptions): SpatialCompatController {
  let attempt: Attempt | null = null
  let generation = 0
  const destroySessions = new Set<XRSessionLike>()
  const endPromises = new Map<XRSessionLike, Promise<void>>()
  let destroyed = false
  let container: HTMLElement | null = null
  let modeButtons: Array<{ mode: SpatialCompatMode | null; element: HTMLButtonElement }> = []
  let removeStyle: (() => void) | null = null
  /** Null: one button, and the surroundings are switched inside. */
  const buttonModes = options.modes ? modes : [null]
  let currentMode: SpatialCompatMode | null = buttonModes[0] ?? null
  let lastDiagnostics: SpatialCompatDiagnostics | null = null
  const window = asRecord(realm.window)
  const document = (realm.document ?? window?.document) as
    | Document
    | undefined
  const runtimeHost = (options.root ?? document?.body ?? null) as
    | HTMLElement
    | null
  const listeners = new Set<(state: SpatialCompatSnapshot) => void>()
  let currentDetection = detection
  const state: SpatialCompatSnapshot = {
    status: eligible ? 'ready' : 'disabled',
    reason: eligible ? null : disabledReason,
    error: null,
    generation: 0,
    sessionOwned: false,
    visibilityState: null,
  }

  function snapshot(): SpatialCompatSnapshot {
    return {
      ...state,
      sessionOwned: attempt?.session != null || destroySessions.size > 0,
    }
  }

  function report(phase: SpatialCompatErrorPhase, cause: unknown): string {
    const message = errorMessage(cause)
    try {
      options.onError?.({ phase, message, cause })
    } catch {
      // Consumer callbacks must not interrupt session cleanup.
    }
    return message
  }

  function updateButtons() {
    const { status, sessionOwned } = snapshot()
    modeButtons.forEach(({ mode, element }, index) => {
      const { text, label } = MODE_TEXT[mode ?? 'vr']
      const own = mode === currentMode
      element.hidden = sessionOwned && !own
      element.style.display = element.hidden ? 'none' : ''
      element.textContent = sessionOwned
        ? 'Exit'
        : status === 'starting' && own
          ? '…'
          : `${status === 'error' && own ? 'Retry ' : ''}${(index === 0 ? options.buttonLabel : undefined) ?? text}`
      element.title = sessionOwned
        ? 'Exit spatial mode'
        : status === 'error' && own ? `${label} (${state.error ?? 'failed'}; press to retry)` : label
      element.ariaLabel = element.title
      element.disabled = ['starting', 'ending', 'destroying', 'disabled', 'destroyed'].includes(status)
    })
  }

  function removeButtons() {
    container?.remove()
    container = null
    modeButtons = []
    removeStyle?.()
    removeStyle = null
  }

  function emit() {
    updateButtons()
    const current = snapshot()
    for (const listener of listeners) {
      try {
        listener(current)
      } catch {
        // Subscribers are observers and cannot corrupt the session state machine.
      }
    }
  }

  function setState(
    status: SpatialCompatStatus,
    reason: string | null,
    error: string | null = null,
  ) {
    state.status = status
    state.reason = reason
    state.error = error
    emit()
  }

  function isCurrent(owner: Attempt): boolean {
    return !destroyed && attempt === owner && owner.generation === generation
  }

  function disposeRuntime(owner: Attempt) {
    const runtime = owner.runtime
    if (!runtime) return
    owner.runtime = null
    try {
      lastDiagnostics = runtime.getDiagnostics?.() ?? lastDiagnostics
      runtime.dispose()
    } catch (error) {
      report('destroy', error)
    }
  }

  function detach(owner: Attempt): XRSessionLike | null {
    const session = owner.session
    if (session && owner.endListener) {
      session.removeEventListener('end', owner.endListener)
    }
    owner.endListener = null
    disposeRuntime(owner)
    owner.session = null
    return session
  }

  function onEnd(owner: Attempt) {
    if (attempt !== owner) return
    const session = owner.session
    attempt = null
    detach(owner)
    if (session) endPromises.delete(session)
    // End events can race SDK/native injection and ready completion. Refresh the
    // evidence before choosing the terminal state instead of returning stale ready.
    revalidateOfficialRuntime()
    state.visibilityState = null
    if (destroyed) {
      if (destroySessions.size > 0) setState('destroying', 'destroy-requested')
      else setState('destroyed', 'destroyed')
    } else if (!eligible) {
      setState('disabled', disabledReason)
    } else if (owner.terminalFailure) {
      setState(
        'error',
        owner.terminalFailure.reason,
        owner.terminalFailure.error,
      )
    } else {
      setState('ready', 'session-ended')
      offer()
    }
  }

  function staleStartResult(): SpatialCompatStartResult {
    return {
      started: false,
      reason: destroyed ? 'destroyed' : 'session-ended',
    }
  }

  function failRequest(owner: Attempt, cause: unknown): SpatialCompatStartResult {
    if (attempt !== owner) return staleStartResult()
    const message = report('request', cause)
    attempt = null
    setState('error', 'request-failed', message)
    return { started: false, reason: 'request-failed', error: message }
  }

  function failRuntime(owner: Attempt, cause: unknown): SpatialCompatStartResult {
    if (!isCurrent(owner)) return staleStartResult()
    const message = report('runtime-import', cause)
    owner.terminalFailure = { reason: 'runtime-failed', error: message }
    setState('error', 'runtime-failed', message)
    // Stop rendering immediately; session end may reject and must not leave a
    // failed runtime's frame callback or GPU resources active.
    disposeRuntime(owner)

    // The session was acquired, so make a best-effort end. Session ownership
    // remains until the end event even though runtime disposal already ran.
    if (owner.session) {
      owner.endRequested = true
      void requestSessionEnd(owner.session).catch(error => {
        if (owner.session) endPromises.delete(owner.session)
        owner.endRequested = false
        report('end', error)
      })
    }
    return { started: false, reason: 'runtime-failed', error: message }
  }

  async function attachRuntime(
    owner: Attempt,
    session: XRSessionLike,
  ): Promise<SpatialCompatStartResult> {
    try {
      const runtimeModule = runtimeLoader
        ? await runtimeLoader()
        : (await import('./spatial/spatial-runtime')) as WebXrRuntimeModule
      if (!isCurrent(owner)) return staleStartResult()
      if (!revalidateOfficialRuntime()) {
        await end()
        return { started: false, reason: 'not-eligible' }
      }

      const onVisibilityChange = (visibility: string | null) => {
        if (!isCurrent(owner)) return
        state.visibilityState = visibility
        emit()
      }
      const runtimeOptions = owner.showRoom
        ? { ...options.spatial, surroundings: 'room' as const }
        : options.spatial
      const runtime = runtimeOptions
        ? runtimeModule.createWebXrRuntime(
            session,
            onVisibilityChange,
            runtimeHost ?? undefined,
            runtimeOptions,
          )
        : runtimeModule.createWebXrRuntime(
            session,
            onVisibilityChange,
            runtimeHost ?? undefined,
          )
      owner.runtime = runtime
      if (runtime.ready) {
        setState('starting', 'runtime-ready-pending')
        // Always await ready, even after an end request, so a later rejection is
        // handled instead of becoming an unhandled promise rejection.
        await runtime.ready
      }
      // Destroy, end, or a newer generation may have won while ready was pending.
      if (!isCurrent(owner)) return staleStartResult()
      // Revalidate for every runtime.
      if (!revalidateOfficialRuntime()) {
        disposeRuntime(owner)
        await end()
        return { started: false, reason: 'not-eligible' }
      }
      if (owner.endRequested) {
        return { started: false, reason: 'session-ended' }
      }
      setState('active', 'session-started')
      return { started: true, generation: owner.generation }
    } catch (error) {
      return failRuntime(owner, error)
    }
  }

  function revalidateOfficialRuntime(): boolean {
    const latest = detectOfficialRuntime(realm)
    currentDetection = latest
    if (
      latest.decision !== 'official-runtime' &&
      latest.decision !== 'inconclusive' &&
      latest.decision !== 'ssr'
    ) {
      return true
    }

    eligible = false
    disabledReason = latest.decision === 'official-runtime'
      ? 'official-runtime'
      : latest.decision === 'inconclusive'
        ? 'inconclusive-official-signals'
        : 'ssr'
    removeButtons()
    setState('disabled', disabledReason)
    return false
  }

  /** An `immersive-ar` session can show both the room and a virtual space. */
  const defaultMode = () => (options.modes ? modes[0]! : modes.includes('mr') ? 'mr' : 'vr')

  /** Lets the browser show a button of its own, beside ours. Not every browser can. */
  function offer() {
    if (!options.showEnterButton || !eligible || destroyed || typeof xr?.offerSession !== 'function') return
    const mode = defaultMode()
    const accepted = async (session: XRSessionLike) => {
      const result = attempt ? null : await begin(mode, undefined, () => Promise.resolve(session))
      // Nothing took the session over.
      if (!result || (!result.started && result.reason === 'not-eligible')) await session.end()
    }
    try {
      // Rejected when the browser drops the offer; our own button remains.
      void Promise.resolve(xr.offerSession(SESSION_MODES[mode], SESSION_FEATURES)).then(accepted).catch(() => {})
    } catch {
      // Optional.
    }
  }

  function start(
    { mode: requested }: { mode?: SpatialCompatMode } = {},
  ): Promise<SpatialCompatStartResult> {
    const mode = requested ?? defaultMode()
    // Deliberately the first asynchronous operation: preserve transient activation.
    return begin(mode, requested, () => xr!.requestSession(SESSION_MODES[mode], SESSION_FEATURES))
  }

  function begin(
    mode: SpatialCompatMode, requested: SpatialCompatMode | undefined, acquire: () => Promise<XRSessionLike>,
  ): Promise<SpatialCompatStartResult> {
    if (destroyed) {
      return Promise.resolve({ started: false, reason: 'destroyed' })
    }
    if (!eligible || !xr || !modes.includes(mode)) {
      return Promise.resolve({ started: false, reason: 'not-eligible' })
    }
    if (attempt) {
      return Promise.resolve({
        started: false,
        reason: state.status === 'starting' ? 'start-pending' : 'session-active',
      })
    }
    if (!revalidateOfficialRuntime()) {
      return Promise.resolve({ started: false, reason: 'not-eligible' })
    }

    const owner: Attempt = {
      generation: ++generation,
      session: null,
      runtime: null,
      endListener: null,
      endRequested: false,
      showRoom: false,
      endPromise: null,
      terminalFailure: null,
    }
    attempt = owner
    currentMode = options.modes ? mode : null
    owner.showRoom = requested === 'mr' || (options.modes !== undefined && mode === 'mr')
    state.generation = owner.generation
    state.visibilityState = null
    setState('starting', 'request-pending')

    let request: Promise<XRSessionLike>
    try {
      request = acquire()
    } catch (error) {
      return Promise.resolve(failRequest(owner, error))
    }

    return Promise.resolve(request).then(
      async session => {
        if (!isCurrent(owner)) {
          destroySessions.add(session)
          await endDestroyedSession(session)
          return staleStartResult()
        }

        owner.session = session
        owner.endListener = () => onEnd(owner)
        // Attach before the dynamic import so an end during loading is not missed.
        session.addEventListener('end', owner.endListener)
        if (!revalidateOfficialRuntime()) {
          await end()
          return { started: false, reason: 'not-eligible' }
        }
        setState('starting', 'runtime-loading')
        return attachRuntime(owner, session)
      },
      error => failRequest(owner, error),
    )
  }

  function end(): Promise<SpatialCompatEndResult> {
    if (destroyed) {
      return Promise.resolve({ endRequested: false, reason: 'destroyed' })
    }
    const owner = attempt
    if (!owner) {
      return Promise.resolve({ endRequested: false, reason: 'no-session' })
    }
    const session = owner.session
    if (!session) {
      return Promise.resolve({ endRequested: false, reason: 'start-pending' })
    }
    if (owner.endPromise) return owner.endPromise

    owner.endRequested = true
    if (eligible) setState('ending', 'end-requested')
    else setState('disabled', disabledReason)

    try {
      const promise = requestSessionEnd(session).then(
        () => ({ endRequested: true as const }),
        error => {
          const message = report('end', error)
          endPromises.delete(session)
          owner.endRequested = false
          owner.endPromise = null
          if (isCurrent(owner)) {
            if (eligible) setState('error', 'end-failed', message)
            else setState('disabled', disabledReason, message)
          }
          return {
            endRequested: false as const,
            reason: 'end-failed' as const,
            error: message,
          }
        },
      )
      owner.endPromise = promise
      return promise
    } catch (error) {
      const message = report('end', error)
      endPromises.delete(session)
      owner.endRequested = false
      owner.endPromise = null
      if (isCurrent(owner)) {
        if (eligible) setState('error', 'end-failed', message)
        else setState('disabled', disabledReason, message)
      }
      return Promise.resolve({
        endRequested: false,
        reason: 'end-failed',
        error: message,
      })
    }
  }

  function requestSessionEnd(session: XRSessionLike): Promise<void> {
    const pending = endPromises.get(session)
    if (pending) return pending

    const promise = (async () => {
      await session.end()
    })()
    // Keep the settled promise until end-event/destroy cleanup. This prevents
    // End->Destroy from calling session.end() again before the end event.
    endPromises.set(session, promise)
    return promise
  }

  async function endDestroyedSession(session: XRSessionLike): Promise<void> {
    try {
      await requestSessionEnd(session)
      destroySessions.delete(session)
      if (destroyed && destroySessions.size === 0) {
        setState('destroyed', 'destroyed')
      } else if (destroyed) {
        setState('destroying', 'destroy-requested')
      }
    } catch (error) {
      // Keep the owner so a later destroy() can retry instead of forgetting it.
      const message = report('destroy', error)
      setState('destroyed', 'destroy-end-failed', message)
    } finally {
      // A rejected raw promise must not prevent an explicit later retry.
      endPromises.delete(session)
    }
  }

  async function destroy(): Promise<void> {
    if (destroyed && destroySessions.size === 0) return
    if (!destroyed) {
      destroyed = true
      generation += 1
      state.generation = generation
      const owner = attempt
      attempt = null
      const session = owner ? detach(owner) : null
      if (session) destroySessions.add(session)
      removeButtons()
      state.visibilityState = null
      setState('destroying', 'destroy-requested')
    }

    for (const session of [...destroySessions]) {
      await endDestroyedSession(session)
    }
    if (destroySessions.size === 0) {
      setState('destroyed', 'destroyed')
    }
  }

  function createEnterButton() {
    if (!eligible || !options.showEnterButton || destroyed) return
    if (!document || !runtimeHost) return

    container = document.createElement('div')
    container.dataset.spatialCompatRoot = ''
    if (!options.root) container.className = 'spatial-compat-buttons'
    removeStyle = installButtonStyle(document)
    for (const mode of buttonModes) {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = 'spatial-compat-button'
      element.dataset.spatialCompatEnter = mode ?? ''
      element.addEventListener('click', () => {
        if (attempt?.session) void end()
        else void start(mode ? { mode } : {})
      })
      container.appendChild(element)
      modeButtons.push({ mode, element })
    }
    runtimeHost.appendChild(container)
    updateButtons()
  }

  createEnterButton()
  offer()

  return {
    get detection() {
      return currentDetection
    },
    capability,
    getState: snapshot,
    subscribe(listener) {
      listeners.add(listener)
      listener(snapshot())
      return () => listeners.delete(listener)
    },
    getCompatibilityIssues() {
      const runtime = attempt?.runtime
      const getIssues = runtime?.getCompatibilityIssues
      if (!runtime || !getIssues) return []
      return copyCompatibilityIssues(getIssues.call(runtime))
    },
    getScenes() {
      return attempt?.runtime?.getScenes?.() ?? []
    },
    getDiagnostics() {
      return attempt?.runtime?.getDiagnostics?.() ?? lastDiagnostics
    },
    locateKey(key) {
      return attempt?.runtime?.locateKey?.(key) ?? null
    },
    modes,
    start,
    end,
    destroy,
  }
}
