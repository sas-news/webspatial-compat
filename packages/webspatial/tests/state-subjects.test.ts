import { expect, it } from 'vitest'
import { stateSubjects } from '../src/spatial/snapshot'

it('finds the elements whose hover state matters', () => {
  expect(stateSubjects(`
    button[data-sc-h] { color: red }
    .card[data-sc-h] > .title, a:not(.x)[data-sc-a]::before { color: red }
    .plain { color: blue }
    [data-sc-root] .menu [data-sc-h] { color: red }
  `)).toEqual(['button', '.card', 'a:not(.x)', ':root .menu *'])
})

it('gives up on selectors it cannot take apart', () => {
  expect(stateSubjects('.a { &[data-sc-h] { color: red } }')).toBeNull()
  expect(stateSubjects(':is(.a[data-sc-h], .b) { color: red }')).toBeNull()
  expect(stateSubjects('.a { color: red }')).toEqual([])
})

it('stays fast with large embedded fonts', () => {
  const font = `@font-face { src: url("data:font/woff2;base64,${'A'.repeat(1_000_000)}") }`
  const started = performance.now()
  expect(stateSubjects(`${font} button[data-sc-h] { color: red }`)).toEqual(['button'])
  // It took over a minute when the time grew with the square of the size.
  expect(performance.now() - started).toBeLessThan(1000)
})
