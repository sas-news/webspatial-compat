/** Romaji to hiragana, as typed on a Latin keyboard. */
const TABLE = /* @__PURE__ */ (() => {
  const table = new Map<string, string>()
  const VOWELS = 'aiueo'
  const row = (prefix: string, kana: string) =>
    kana.split(' ').forEach((value, i) => {
      if (value !== '_') table.set(prefix + VOWELS[i], value)
    })
  const rows: Record<string, string> = {
    '': 'あ い う え お', k: 'か き く け こ', s: 'さ し す せ そ', t: 'た ち つ て と',
    n: 'な に ぬ ね の', h: 'は ひ ふ へ ほ', m: 'ま み む め も', y: 'や _ ゆ いぇ よ',
    r: 'ら り る れ ろ', w: 'わ うぃ _ うぇ を', g: 'が ぎ ぐ げ ご', z: 'ざ じ ず ぜ ぞ',
    d: 'だ ぢ づ で ど', b: 'ば び ぶ べ ぼ', p: 'ぱ ぴ ぷ ぺ ぽ',
    f: 'ふぁ ふぃ ふ ふぇ ふぉ', v: 'ゔぁ ゔぃ ゔ ゔぇ ゔぉ', j: 'じゃ じ じゅ じぇ じょ',
    sh: 'しゃ し しゅ しぇ しょ', ch: 'ちゃ ち ちゅ ちぇ ちょ', ts: 'つぁ つぃ つ つぇ つぉ',
    th: 'てゃ てぃ てゅ てぇ てょ', dh: 'でゃ でぃ でゅ でぇ でょ',
    x: 'ぁ ぃ ぅ ぇ ぉ', l: 'ぁ ぃ ぅ ぇ ぉ', xy: 'ゃ _ ゅ _ ょ', ly: 'ゃ _ ゅ _ ょ',
  }
  for (const [prefix, kana] of Object.entries(rows)) row(prefix, kana)
  for (const [prefix, base] of Object.entries({
    k: 'き', s: 'し', t: 'ち', n: 'に', h: 'ひ', m: 'み', r: 'り', g: 'ぎ', z: 'じ', d: 'ぢ',
    b: 'び', p: 'ぴ', j: 'じ',
  })) row(`${prefix}y`, `${base}ゃ ${base}ぃ ${base}ゅ ${base}ぇ ${base}ょ`)
  table.set('xtu', 'っ').set('ltu', 'っ').set('xtsu', 'っ').set('ltsu', 'っ')
  return table
})()

const beginsKana = (text: string) => [...TABLE.keys()].some(key => key.startsWith(text))

/** Converts what is complete; `rest` waits for more letters. */
export function toKana(input: string, finished = false): { kana: string; rest: string } {
  let kana = ''
  let rest = input.toLowerCase()
  next: while (rest) {
    if (/^nn/.test(rest)) {
      kana += 'ん'
      rest = rest.slice(2)
      continue
    }
    if (/^n[^aiueoy]/.test(rest) || (finished && rest === 'n')) {
      kana += 'ん'
      rest = rest.slice(1)
      continue
    }
    if (/^([b-df-hj-np-tv-z])\1/.test(rest)) {
      kana += 'っ'
      rest = rest.slice(1)
      continue
    }
    for (let length = Math.min(4, rest.length); length > 0; length -= 1) {
      const found = TABLE.get(rest.slice(0, length))
      if (!found) continue
      kana += found
      rest = rest.slice(length)
      continue next
    }
    if (!finished && beginsKana(rest)) break
    kana += rest[0]
    rest = rest.slice(1)
  }
  return { kana, rest }
}

export const toKatakana = (text: string) =>
  text.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60))
