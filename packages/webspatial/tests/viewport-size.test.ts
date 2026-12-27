import { expect, it } from 'vitest'
import { viewportSize } from '../src/spatial/layers'

const size = (innerWidth: number, innerHeight: number, clientWidth: number) =>
  viewportSize({ innerWidth, innerHeight, document: { documentElement: { clientWidth } } } as unknown as Window)

it('uses the window, with or without a scrollbar', () => {
  expect(size(1280, 800, 1280)).toEqual({ width: 1280, height: 800 })
  expect(size(1280, 800, 1265)).toEqual({ width: 1280, height: 800 })
})

it('is not enlarged by content sticking out of a mobile page', () => {
  expect(size(1280, 800, 1024)).toEqual({ width: 1024, height: 640 })
})
