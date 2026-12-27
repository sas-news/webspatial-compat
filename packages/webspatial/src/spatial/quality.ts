/** GPU load, from light to sharp. `viewport` is the rendered share of the framebuffer per axis. */
export const GPU_LEVELS = [
  { viewport: 0.6, foveation: 1 },
  { viewport: 0.72, foveation: 0.9 },
  { viewport: 0.85, foveation: 0.6 },
  { viewport: 1, foveation: 0.3 },
  { viewport: 1, foveation: 0 },
] as const

/** Texture pixels per CSS pixel; decides what a repaint of the page costs. */
export const PAGE_LEVELS = [1, 1.25, 1.5, 2] as const

/** Share of late frames that makes the picture lighter, and that allows more. */
const TOO_SLOW = 0.1
const SMOOTH = 0.02
const WINDOW_MS = 1500
const RAISE_AFTER_MS = 8000
/** A level that just proved too heavy is not tried again for this long. */
const RETRY_AFTER_MS = 60_000
const SLOW_CAPTURE_MS = 90
const FAST_CAPTURE_MS = 35
const CAPTURES = 4

/** One adjustable setting that steps down at once and up hesitantly. */
class Dial {
  private ceilingUntil = 0
  private raisedAt = -Infinity
  private changedAt = 0

  constructor(public level: number, private readonly top: number) {
    this.level = Math.min(top, Math.max(0, Math.round(level) || 0))
  }

  lower(now: number) {
    if (this.level === 0) return false
    // Too much right after an increase: the previous level was the limit.
    const relapse = now - this.raisedAt < RAISE_AFTER_MS
    this.ceilingUntil = now + (relapse ? RETRY_AFTER_MS : RAISE_AFTER_MS)
    this.level -= 1
    this.changedAt = now
    return true
  }

  raise(now: number) {
    if (this.level === this.top || now < this.ceilingUntil) return false
    if (now - this.changedAt < RAISE_AFTER_MS) return false
    this.level += 1
    this.raisedAt = this.changedAt = now
    return true
  }
}

/** Finds the sharpest picture this headset shows without dropping frames. */
export class Quality {
  private readonly gpu: Dial
  private readonly page: Dial
  private frames = 0
  private late = 0
  private elapsed = 0
  private smoothFor = 0
  private costs: number[] = []

  constructor(saved: { gpu: number; page: number } = { gpu: 2, page: 2 }) {
    this.gpu = new Dial(saved.gpu, GPU_LEVELS.length - 1)
    this.page = new Dial(saved.page, PAGE_LEVELS.length - 1)
  }

  get levels() {
    return { gpu: this.gpu.level, page: this.page.level }
  }

  /**
   * `mirroring`: the page was being repainted, which can delay a frame whatever
   * the GPU does. Returns true when the level changed.
   */
  frame(now: number, interval: number, period: number, mirroring: boolean): boolean {
    if (mirroring || !(interval > 0) || interval > 1000) return false
    this.frames += 1
    this.elapsed += interval
    if (interval > period * 1.5) this.late += 1
    if (this.elapsed < WINDOW_MS || this.frames < 20) return false
    const share = this.late / this.frames
    const { elapsed } = this
    this.frames = this.late = this.elapsed = 0
    if (share > TOO_SLOW) {
      this.smoothFor = 0
      return this.gpu.lower(now)
    }
    this.smoothFor = share <= SMOOTH ? this.smoothFor + elapsed : 0
    if (this.smoothFor < RAISE_AFTER_MS || !this.gpu.raise(now)) return false
    this.smoothFor = 0
    return true
  }

  /** `cost`: milliseconds until a change of the page was painted. */
  capture(now: number, cost: number): boolean {
    this.costs.push(cost)
    if (this.costs.length < CAPTURES) return false
    // The median: one expensive repaint of everything says little.
    const median = this.costs.sort((a, b) => a - b)[CAPTURES >> 1]!
    this.costs = []
    if (median > SLOW_CAPTURE_MS) return this.page.lower(now)
    return median < FAST_CAPTURE_MS && this.page.raise(now)
  }
}
