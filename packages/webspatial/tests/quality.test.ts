import { expect, it } from 'vitest'
import { Quality } from '../src/spatial/quality'

const PERIOD = 1000 / 72

/** Runs frames that take as long as `cost(level)` says; returns the level over time. */
function run(quality: Quality, seconds: number, cost: (gpu: number) => number, from = 0) {
  const seen: number[] = []
  let now = from
  while (now < from + seconds * 1000) {
    const interval = Math.ceil(cost(quality.levels.gpu) / PERIOD) * PERIOD
    now += interval
    quality.frame(now, interval, PERIOD, false)
    seen.push(quality.levels.gpu)
  }
  return { seen, now }
}

it('goes down at once when frames are late, and stops where they are not', () => {
  const quality = new Quality({ gpu: 4, page: 2 })
  const { seen } = run(quality, 10, gpu => (gpu > 1 ? 20 : 10))
  expect(seen.at(-1)).toBe(1)
})

it('goes up slowly, and does not keep trying a level that is too heavy', () => {
  const quality = new Quality({ gpu: 1, page: 2 })
  const { seen } = run(quality, 60, gpu => (gpu > 2 ? 20 : 10))
  expect(Math.max(...seen)).toBe(3)
  const changes = seen.filter((level, i) => i > 0 && level !== seen[i - 1]).length
  expect(changes).toBe(3)
  expect(seen.at(-1)).toBe(2)
})

it('ignores frames delayed by a repaint of the page', () => {
  const quality = new Quality({ gpu: 3, page: 2 })
  for (let now = 0; now < 5000; now += 40) quality.frame(now, 40, PERIOD, true)
  expect(quality.levels.gpu).toBe(3)
})

it('lowers the page resolution when repaints are slow, not for a single one', () => {
  const quality = new Quality({ gpu: 2, page: 2 })
  for (const cost of [300, 40, 50, 45]) quality.capture(1000, cost)
  expect(quality.levels.page).toBe(2)
  for (const cost of [130, 140, 120, 150]) quality.capture(2000, cost)
  expect(quality.levels.page).toBe(1)
})

it('accepts damaged saved values', () => {
  expect(new Quality({ gpu: Number.NaN, page: 99 }).levels).toEqual({ gpu: 0, page: 3 })
})
