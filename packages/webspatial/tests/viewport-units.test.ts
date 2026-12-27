import { describe, expect, it } from 'vitest'
import { fixViewportUnits } from '../src/spatial/css'
import { bandLasts } from '../src/spatial/snapshot'

const size = { width: 1000, height: 500 }
const fix = (css: string) => fixViewportUnits(css, size)

describe('viewport units in an image larger than the window', () => {
  it('turns them into px', () => {
    expect(fix('{ height: 100vh; width: 50vw; }')).toBe('{ height: 500px; width: 500px; }')
    expect(fix('{ margin: -10dvh .5svw; }')).toBe('{ margin: -50px 5px; }')
    expect(fix('{ height: calc(100vh - 2rem); width: min(10vmax,20vmin) }'))
      .toBe('{ height: calc(500px - 2rem); width: min(100px,100px) }')
  })
  it('leaves names and other units alone', () => {
    const css = '{ --a: h-100vh; animation: x-10vw 2s; width: 10px } .w-\\[50vw\\] {}'
    expect(fix(css)).toBe(css)
  })
})

describe('rows of the page kept for scrolling', () => {
  const band = { x: 0, top: 200, bottom: 1200, end: 3000, page: 500 }
  it('last while enough is left around the window', () => {
    expect(bandLasts(band, 450)).toBe(true)
    expect(bandLasts(band, 230)).toBe(false)
    expect(bandLasts(band, 680)).toBe(false)
  })
  it('need no reserve where the document ends', () => {
    expect(bandLasts({ ...band, top: 0 }, 0)).toBe(true)
    expect(bandLasts({ ...band, bottom: 3000 }, 2500)).toBe(true)
  })
})
