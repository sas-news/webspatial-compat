import { expect, it } from 'vitest'
import { EarlierText } from '../src/spatial/text-input'

const type = (before: string, values: Array<[string, number]>) => {
  const earlier = new EarlierText(before)
  return values.map(([value, at]) => earlier.complete(value, at)).at(-1)
}

it('keeps earlier text that the first key overwrote', () => {
  expect(type('abc', [['x', 0], ['xy', 200]])).toBe('abcxy')
  expect(type('abc', [['', 0], ['x', 5], ['xy', 200]])).toBe('abcxy')
})

it('accepts a keyboard that continues the earlier text', () => {
  expect(type('abc', [['abcd', 0], ['abc', 200], ['ab', 400]])).toBe('ab')
})

it('accepts erasing', () => {
  expect(type('abc', [['ab', 0], ['', 200], ['z', 900]])).toBe('z')
  expect(type('abc', [['', 0], ['z', 900]])).toBe('z')
  expect(type('', [['あ', 0], ['', 300], ['い', 310]])).toBe('い')
})
