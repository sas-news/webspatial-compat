import { expect, it } from 'vitest'
import { toKana, toKatakana } from '../src/spatial/kana'

it('converts romaji while it is typed', () => {
  const type = (text: string) => {
    let done = ''
    let rest = ''
    for (const letter of text) {
      const next = toKana(rest + letter)
      done += next.kana
      rest = next.rest
    }
    return done + toKana(rest, true).kana
  }
  expect(type('konnnichiha')).toBe('こんにちは')
  expect(type('nihongo')).toBe('にほんご')
  expect(type('gakkou')).toBe('がっこう')
  expect(type('kyouto')).toBe('きょうと')
  expect(type('jyuusho')).toBe('じゅうしょ')
  expect(type('matcha')).toBe('まtちゃ')
  expect(type('maccha')).toBe('まっちゃ')
  expect(type('sinyou')).toBe('しにょう')
  expect(type('hon')).toBe('ほん')
  expect(type('xtu')).toBe('っ')
  expect(toKana('ky')).toEqual({ kana: '', rest: 'ky' })
  expect(toKatakana('こーひー')).toBe('コーヒー')
})
