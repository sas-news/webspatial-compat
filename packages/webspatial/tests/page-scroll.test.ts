import { expect, it } from 'vitest'
import { pageScroll } from '../src/spatial/layers'

it('takes a page without elements, as during a reload, for one that does not scroll', () => {
  const win = { document: { documentElement: null, body: null }, scrollX: 0, scrollY: 0 }
  expect(pageScroll(win as unknown as Window)).toEqual({ x: 0, y: 0, maxX: 0, maxY: 0 })
})
