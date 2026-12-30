/**
 * Plays the animations of `useAnimation` and `useEntityAnimation`. The official
 * ones are played by the native runtime; states, commands and callbacks follow it.
 */
import { placeEntity, poseOf } from '../spatial/entity-pose'
import { getRegistry } from '../spatial/registry'
import type { EntityNode, EntityPose } from '../spatial/registry'

type Ease = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut'
export type PlayState = 'idle' | 'queued' | 'running' | 'paused' | 'finished'
type Command = 'play' | 'pause' | 'stop' | 'reset' | 'finish' | 'cancel'
/** Numbers by their path, such as `transform.translate.x`. */
type Numbers = Record<string, number>

interface Key {
  at: number
  /** Null takes what the target has when playing starts. */
  value: number | null
  ease: Ease
}

export interface Motion {
  duration: number
  delay: number
  rate: number
  loop: 'once' | 'again' | 'back'
  autoStart: boolean
  tracks: Map<string, Key[]>
}

const AXES = ['x', 'y', 'z'] as const
const EASES: Record<Ease, readonly [number, number] | null> = {
  linear: null, easeIn: [0.42, 1], easeOut: [0, 0.58], easeInOut: [0.42, 0.58],
}

/** `cubic-bezier(x1, 0, x2, 1)`, which all of the curves are. */
export function eased(ease: Ease, t: number): number {
  const curve = EASES[ease]
  if (!curve || t <= 0 || t >= 1) return Math.min(1, Math.max(0, t))
  const [x1, x2] = curve
  let low = 0
  let high = 1
  let u = t
  for (let i = 0; i < 24; i += 1) {
    const x = 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u * u * x2 + u ** 3
    if (x < t) low = u
    else high = u
    u = (low + high) / 2
  }
  return 3 * (1 - u) * u * u + u ** 3
}

function fail(reason: string): never {
  throw new Error(`[spatial-compat] animation: ${reason}`)
}

/** The numbers in `{ transform: { translate: { x } } }`, `{ position: { x } }` and so on. */
function numbersOf(values: any, groups: readonly string[]): Numbers {
  const found: Numbers = {}
  const add = (path: string, value: unknown) => {
    if (value === undefined) return
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(`invalid value for ${path}`)
    if (path === 'opacity' && (value < 0 || value > 1)) fail('opacity must be between 0 and 1')
    found[path] = value
  }
  for (const group of groups) {
    const part = group.split('.').reduce((inner, name) => inner?.[name], values)
    if (group === 'opacity') add(group, part)
    else if (part) for (const axis of AXES) add(`${group}.${axis}`, part[axis])
  }
  return found
}

export const ELEMENT_GROUPS = ['opacity', 'transform.translate', 'transform.rotate', 'transform.scale']
export const ENTITY_GROUPS = ['position', 'rotation', 'scale']

/** `sparse`: what only one of the ends has comes from the target. */
export function parseMotion(config: any, groups: readonly string[], sparse: boolean): Motion {
  const positive = (name: string, fallback: number) => {
    const value = config[name] ?? fallback
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) fail(`${name} must be a number above 0`)
    return value as number
  }
  const { timeline } = config
  if (timeline && config.duration === undefined && Object.keys(timeline).some(key => key.endsWith('%'))) {
    fail('duration is needed for a timeline with percentages')
  }
  const duration = positive('duration', 0.3)
  const delay = config.delay ?? 0
  if (typeof delay !== 'number' || !Number.isFinite(delay) || delay < 0) fail('delay must be 0 or more')
  const usual = config.timingFunction ?? (sparse ? 'easeInOut' : 'linear')
  const easeOf = (name: unknown): Ease =>
    (Object.hasOwn(EASES, name as string) ? name as Ease : fail(`unknown timingFunction ${String(name)}`))
  easeOf(usual)

  const frames = timeline
    ? Object.entries<any>(timeline).map(([key, values]) => {
      const share = key === 'from' ? 0 : key === 'to' ? 1
        : /^\d+(\.\d+)?%$/.test(key) ? Number.parseFloat(key) / 100 : Number.NaN
      if (!(share <= 1) || !values || typeof values !== 'object') fail(`invalid timeline frame "${key}"`)
      return { share, values }
    }).sort((a, b) => a.share - b.share)
    : [{ share: 0, values: config.from ?? {} }, { share: 1, values: config.to ?? fail('`to` is missing') }]
  if (frames[0]?.share !== 0 || frames.at(-1)!.share !== 1) fail('a timeline needs its start and its end')
  if (!sparse && !timeline && !config.from) fail('`from` is missing')

  const tracks = new Map<string, Key[]>()
  for (const { share, values } of frames) {
    const ease = easeOf(values.timingFunction ?? usual)
    for (const [path, value] of Object.entries(numbersOf(values, groups))) {
      const keys = tracks.get(path) ?? []
      if (keys.at(-1)?.at === share * duration) fail(`${path} is given twice for one time`)
      keys.push({ at: share * duration, value, ease })
      tracks.set(path, keys)
    }
  }
  if (tracks.size === 0) fail('nothing to animate')
  for (const [path, keys] of tracks) {
    const missing = [[0, 'unshift'], [duration, 'push']] as const
    for (const [at, put] of missing) {
      if (keys.some(key => key.at === at)) continue
      if (!sparse) fail(`${path} needs a value at the start and at the end`)
      keys[put]({ at, value: null, ease: easeOf(usual) })
    }
  }
  return {
    duration, delay, tracks,
    rate: positive('playbackRate', 1),
    loop: !config.loop ? 'once' : config.loop.reverse ? 'back' : 'again',
    autoStart: config.autoStart !== false,
  }
}

export function sampleTrack(keys: readonly Key[], at: number, base: number): number {
  const value = (key: Key) => key.value ?? base
  const next = keys.findIndex(key => key.at > at)
  if (next < 0) return value(keys.at(-1)!)
  if (next === 0) return value(keys[0]!)
  const a = keys[next - 1]!
  const b = keys[next]!
  return value(a) + (value(b) - value(a)) * eased(a.ease, (at - a.at) / (b.at - a.at))
}

/** What an animation moves. */
interface Target {
  /** Its present numbers; read whenever playing starts. */
  read(): Numbers
  write(numbers: Numbers, final: boolean): void
  /** Undoes everything, for the ordinary page after a session. */
  release(): void
}

type Config = Record<string, any>
const now = () => performance.now() / 1000

/** The same animation, whatever functions it calls. */
const signature = (config: Config) => JSON.stringify(
  config.timeline ? { ...config, from: undefined, to: undefined } : config,
  (_key, value) => (typeof value === 'function' ? undefined : value))

/** One animation. It plays while it has a target and the page is shown in space. */
export abstract class Player<Owner extends object> {
  playState: PlayState = 'idle'
  protected motion: Motion
  /** The numbers told last: at every change of state, not for every frame. */
  protected told: Numbers | null = null
  protected owner: Owner | null = null
  private target: Target | null = null
  private waiting: Command[] = []
  private base: Numbers = {}
  /** Seconds played, counting the delay; the clock runs from `since`. */
  private played = 0
  private since = 0
  private started = false
  private version = 0
  private readonly listeners = new Set<() => void>()

  constructor(protected config: Config) {
    this.motion = this.parse(config)
  }

  protected abstract parse(config: Config): Motion
  protected abstract aim(owner: Owner): Target
  /** The numbers in the form of the configuration. */
  protected abstract valuesOf(numbers: Numbers): object

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  readonly getVersion = () => this.version

  protected tell() {
    this.version += 1
    for (const listener of [...this.listeners]) listener()
  }

  /** While its component is mounted. */
  mount() {
    const registry = getRegistry(window)
    const follow = () => this.follow()
    registry.listeners.add(follow)
    registry.motions.add(this.step)
    this.follow()
    return () => {
      registry.listeners.delete(follow)
      registry.motions.delete(this.step)
      this.leave()
    }
  }

  attach(owner: Owner) {
    if (this.owner === owner) return
    if (this.owner) {
      console.warn('[spatial-compat] An animation belongs to one element or entity; the second one is ignored.')
      return
    }
    this.owner = owner
    this.follow()
  }

  detach(owner: Owner) {
    if (this.owner !== owner) return
    this.leave()
    this.owner = null
  }

  private follow() {
    const inSpace = getRegistry(window).session !== null
    if (!inSpace || !this.owner) return this.leave()
    if (this.target) return
    this.target = this.aim(this.owner)
    const commands = this.waiting
    this.waiting = []
    if (this.motion.autoStart) commands.unshift('play')
    this.playState = 'idle'
    if (commands.length === 0) this.tell()
    for (const command of commands) this.run(command)
  }

  private leave() {
    const { target } = this
    if (!target) return
    this.target = null
    this.playState = 'idle'
    this.told = null
    target.release()
    this.tell()
  }

  update(config: Config) {
    const before = signature(this.config)
    this.config = config
    if (signature(config) === before) return
    const next = this.parse(config)
    const active = this.playState === 'running' || this.playState === 'paused'
    const at = active ? this.numbers() : null
    this.motion = next
    if (this.target) this.changed(at)
  }

  /** The configuration has changed while it has a target. `at`: where it is, if active. */
  protected changed(_at: Numbers | null) {
    this.playState = 'idle'
    if (this.motion.autoStart) this.run('play')
    else this.tell()
  }

  /** Starts anew from where the target is now. */
  protected retarget(at: Numbers) {
    for (const [path, keys] of this.motion.tracks) {
      keys[0] = { ...keys[0]!, value: at[path] ?? keys[0]!.value }
    }
    this.restart(at)
  }

  readonly api = (() => {
    const player = this
    const command = (name: Command) => () => player.command(name)
    return {
      play: command('play'), pause: command('pause'), stop: command('stop'),
      reset: command('reset'), finish: command('finish'), cancel: command('cancel'),
      get playState() { return player.playState },
      get isAnimating() { return player.playState === 'running' || player.playState === 'queued' },
      get isPaused() { return player.playState === 'paused' },
      get finished() { return player.playState === 'finished' },
    }
  })()

  private command(name: Command) {
    if (this.target) {
      this.run(name)
      return
    }
    // Outside a session nothing plays; what is asked for meanwhile happens then.
    this.waiting = [...this.waiting, name].slice(-16)
    if (this.owner && getRegistry(window).session) this.playState = 'queued'
    this.tell()
  }

  protected restart(base: Numbers) {
    this.base = base
    this.played = 0
    this.since = now()
    this.started = false
  }

  private run(command: Command) {
    const { playState, target } = this
    const active = playState === 'running' || playState === 'paused'
    if (command === 'play') {
      if (playState === 'running') return
      if (playState !== 'paused') this.restart(target!.read())
      this.since = now()
      this.playState = 'running'
      this.put(this.numbers())
      this.step()
      return
    }
    if (command === 'pause') {
      if (playState !== 'running') return
      this.played = this.time()
      this.playState = 'paused'
      this.put(this.numbers())
      return
    }
    if (command === 'finish') {
      if (playState !== 'finished') this.end(active ? this.base : target!.read())
      return
    }
    if ((command === 'stop' || command === 'cancel') && !active) return
    const values = command === 'stop' ? this.numbers()
      : this.at(0, active ? this.base : target!.read())
    this.playState = 'idle'
    this.put(values, true)
    const { onStop, onReset, onCancel } = this.config
    ;({ stop: onStop, reset: onReset, cancel: onCancel })[command]?.(this.valuesOf(values))
  }

  private end(base: Numbers) {
    this.playState = 'finished'
    const values = this.at(this.motion.duration, base)
    this.put(values, true)
    this.config.onComplete?.(this.valuesOf(values))
  }

  private time() {
    return this.played + (this.playState === 'running' ? now() - this.since : 0)
  }

  private at(seconds: number, base = this.base): Numbers {
    const numbers = { ...base }
    for (const [path, keys] of this.motion.tracks) numbers[path] = sampleTrack(keys, seconds, base[path] ?? 0)
    return numbers
  }

  private numbers(): Numbers {
    const { delay, duration, rate, loop } = this.motion
    const passed = Math.max(0, this.time() - delay) * rate
    if (loop === 'once') return this.at(Math.min(passed, duration))
    const round = Math.floor(passed / duration)
    const within = passed - round * duration
    return this.at(loop === 'back' && round % 2 ? duration - within : within)
  }

  private put(numbers: Numbers, final = false) {
    this.target!.write(numbers, final)
    this.told = numbers
    this.tell()
  }

  /** Called for every frame. */
  private readonly step = () => {
    if (this.playState !== 'running' || !this.target) return
    const { delay, duration, rate, loop } = this.motion
    const passed = this.time() - delay
    if (passed < 0) return
    if (!this.started) {
      this.started = true
      this.config.onStart?.(this.valuesOf(this.numbers()))
      // Which may have stopped it.
      if ((this.playState as PlayState) !== 'running' || !this.target) return
    }
    if (loop === 'once' && passed * rate >= duration) this.end(this.base)
    else this.target.write(this.numbers(), false)
  }
}

const parts = (numbers: Numbers, prefix: string) =>
  ({ x: numbers[`${prefix}.x`]!, y: numbers[`${prefix}.y`]!, z: numbers[`${prefix}.z`]! })

/** In the order in which the official Runtime applies them. */
export function transformOf(numbers: Numbers): string {
  const move = parts(numbers, 'transform.translate')
  const turn = parts(numbers, 'transform.rotate')
  const size = parts(numbers, 'transform.scale')
  return `translate3d(${move.x}px, ${move.y}px, ${move.z}px) ` +
    `rotateZ(${turn.z}deg) rotateY(${turn.y}deg) rotateX(${turn.x}deg) ` +
    `scale3d(${size.x}, ${size.y}, ${size.z})`
}

/** The numbers behind a transform; skewing is lost. */
export function numbersOfTransform(m: DOMMatrixReadOnly): Numbers {
  const x = Math.hypot(m.m11, m.m12, m.m13)
  const y = Math.hypot(m.m21, m.m22, m.m23)
  const z = Math.hypot(m.m31, m.m32, m.m33)
  const degrees = 180 / Math.PI
  return {
    'transform.translate.x': m.m41, 'transform.translate.y': m.m42, 'transform.translate.z': m.m43,
    'transform.rotate.x': Math.atan2(m.m23 / (y || 1), m.m33 / (z || 1)) * degrees,
    'transform.rotate.y': Math.asin(Math.min(1, Math.max(-1, -m.m13 / (x || 1)))) * degrees,
    'transform.rotate.z': Math.atan2(m.m12, m.m11) * degrees,
    'transform.scale.x': x, 'transform.scale.y': y, 'transform.scale.z': z,
  }
}

export class ElementPlayer extends Player<HTMLElement> {
  readonly __kind = 'spatializedMotion'

  protected parse(config: Config) {
    return parseMotion(config, ELEMENT_GROUPS, false)
  }

  private get moves() {
    return [...this.motion.tracks.keys()].some(path => path !== 'opacity')
  }

  protected aim(element: HTMLElement): Target {
    const { style } = element
    const before = ['transform', 'opacity', 'transition'].map(name =>
      [name, style.getPropertyValue(name), style.getPropertyPriority(name)] as const)
    const registry = getRegistry(window)
    // A transition would follow every step late.
    style.setProperty('transition', 'none', 'important')
    return {
      read: () => {
        const { transform, opacity } = getComputedStyle(element)
        return {
          ...numbersOfTransform(new DOMMatrix(transform === 'none' ? '' : transform)),
          opacity: Number(opacity),
        }
      },
      write: numbers => {
        if (this.moves) style.transform = transformOf(numbers)
        if (!this.motion.tracks.has('opacity')) return
        const fresh = !registry.fades.has(element)
        registry.fades.set(element, numbers.opacity!)
        style.opacity = String(numbers.opacity)
        if (fresh) registry.version += 1
      },
      release: () => {
        for (const [name, value, priority] of before) style.setProperty(name, value, priority)
        registry.fades.delete(element)
        registry.version += 1
      },
    }
  }

  protected valuesOf(numbers: Numbers) {
    return {
      ...(this.moves ? {
        transform: {
          translate: parts(numbers, 'transform.translate'),
          rotate: parts(numbers, 'transform.rotate'),
          scale: parts(numbers, 'transform.scale'),
        },
      } : {}),
      ...(this.motion.tracks.has('opacity') ? { opacity: numbers.opacity } : {}),
    }
  }

  /** For the element's `style`, so that React does not undo what was written. */
  get style(): { transform?: string; opacity?: number } {
    const { told } = this
    if (!told) return {}
    return {
      ...(this.moves ? { transform: transformOf(told) } : {}),
      ...(this.motion.tracks.has('opacity') ? { opacity: told.opacity! } : {}),
    }
  }
}

const poseFrom = (numbers: Numbers): EntityPose => ({
  position: parts(numbers, 'position'),
  rotation: parts(numbers, 'rotation'),
  scale: parts(numbers, 'scale'),
})

const propsKey = ({ props }: EntityNode) =>
  JSON.stringify([props.position, props.rotation, props.scale])

export class EntityPlayer extends Player<EntityNode> {
  /** The props under which an ended animation left the entity where it is. */
  private leftUnder: string | null = null

  protected parse(config: Config) {
    return parseMotion(config, ENTITY_GROUPS, true)
  }

  protected aim(node: EntityNode): Target {
    return {
      read: () => numbersOf(poseOf(node), ENTITY_GROUPS),
      write: (numbers, final) => {
        node.pose = poseFrom(numbers)
        this.leftUnder = final ? propsKey(node) : null
        placeEntity(node)
      },
      release: () => {
        node.pose = null
        placeEntity(node)
      },
    }
  }

  /** The entity has new props. They count again once nothing is playing. */
  propsChanged() {
    const node = this.owner
    if (!node?.pose || this.leftUnder === null || propsKey(node) === this.leftUnder) return
    node.pose = null
    placeEntity(node)
  }

  protected override changed(at: Numbers | null) {
    if (at) this.retarget(at)
    this.tell()
  }

  protected valuesOf(numbers: Numbers) {
    return poseFrom(numbers)
  }

  get entityProps(): Partial<EntityPose> {
    return this.told ? poseFrom(this.told) : {}
  }

  /** Moves the entity by hand, while nothing is playing. */
  readonly set = (update: Partial<EntityPose>) => {
    const { owner, playState } = this
    if (!owner || playState === 'running' || playState === 'paused' || !getRegistry(window).session) {
      console.warn('[spatial-compat] set() is ignored while an animation is playing or not bound.')
      return
    }
    this.told = { ...numbersOf(poseOf(owner), ENTITY_GROUPS), ...numbersOf(update, ENTITY_GROUPS) }
    owner.pose = poseFrom(this.told)
    this.leftUnder = propsKey(owner)
    placeEntity(owner)
    this.tell()
  }
}
