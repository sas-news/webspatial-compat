import { expect, it, vi } from 'vitest'

vi.mock('../src/vendor/virtualkeyboard/index.js', () => ({}))
const { keyboardLanguages } = await import('../src/spatial/scene-keyboard')

it('offers English and what the visitor or the page uses', () => {
  expect(keyboardLanguages(['ja', 'en-US'])).toEqual(['en', 'ja', 'kana'])
  expect(keyboardLanguages(['', 'fr-FR'])).toEqual(['en', 'fr'])
  expect(keyboardLanguages(['de'])).toEqual(['en'])
})
