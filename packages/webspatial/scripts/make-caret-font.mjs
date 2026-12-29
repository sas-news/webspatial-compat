// Writes src/spatial/caret-font.ts: a font of three letters without any width of
// their own: nothing at all, a shorter mark and a text cursor. Run with `node scripts/make-caret-font.mjs`.
import { writeFileSync } from 'node:fs'

const FIRST = 0x10fffb
const [LEFT, RIGHT, BOTTOM, TOP] = [-38, 38, -230, 930]
/** Where letters rarely are, so that it shows between them. */
const MARK = [500, 880]
const i16 = (...values) => { const b = Buffer.alloc(values.length * 2); values.forEach((v, i) => b.writeUInt16BE(v & 0xffff, i * 2)); return b }
const u32 = (...values) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b }
const join = Buffer.concat

const bar = (bottom, top) => join([
  i16(1, LEFT, bottom, RIGHT, top, 3, 0), Buffer.from([1, 1, 1, 1]),
  i16(LEFT, 0, RIGHT - LEFT, 0, bottom, top - bottom, 0, bottom - top),
])
const outlines = [bar(...MARK), bar(BOTTOM, TOP)]
const names = ['sc-caret', 'Regular', 'sc-caret', 'sc-caret', '1.0', 'sc-caret'].map(text => Buffer.from(text, 'utf16le').swap16())
let at = 0
const records = names.map((text, i) => { const r = i16(3, 1, 0x409, i + 1, text.length, at); at += text.length; return r })
const tables = {
  'OS/2': join([
    i16(4, 0, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0), Buffer.alloc(10), u32(0, 0, 0, 0), Buffer.from('NONE'),
    i16(0x40, 0xffff, 0xffff, 500, 0, 0, 500, 0), u32(0, 0), i16(0, 0, 0, 0, 0),
  ]),
  cmap: join([i16(0, 1, 3, 10), u32(12), i16(12, 0), u32(28, 0, 1, FIRST, FIRST + 2, 1)]),
  glyf: join(outlines),
  head: join([u32(0x10000, 0x10000, 0, 0x5f0f3cf5), i16(0, 1000), u32(0, 0, 0, 0), i16(LEFT, BOTTOM, RIGHT, TOP, 0, 8, 2, 0, 0)]),
  hhea: join([u32(0x10000), i16(500, 0, 0, 0, LEFT, -RIGHT, RIGHT, 1, 0, 0, 0, 0, 0, 0, 0, 4)]),
  hmtx: i16(0, 0, 0, 0, 0, LEFT, 0, LEFT),
  loca: i16(0, 0, 0, outlines[0].length / 2, join(outlines).length / 2),
  maxp: join([u32(0x10000), i16(4, 4, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0)]),
  name: join([i16(0, 6, 6 + 12 * 6), ...records, ...names]),
  post: u32(0x30000, 0, 0, 0, 0, 0, 0, 0),
}
const sum = data => {
  let total = 0
  for (let i = 0; i < data.length; i += 4) total = (total + data.readUInt32BE(i)) >>> 0
  return total
}
const padded = data => join([data, Buffer.alloc(-data.length & 3)])
const entries = Object.entries(tables)
let offset = 12 + 16 * entries.length
const directory = [u32(0x10000), i16(entries.length, 128, 3, entries.length * 16 - 128)]
let headAt = 0
for (const [tag, data] of entries) {
  if (tag === 'head') headAt = offset
  directory.push(Buffer.from(tag), u32(sum(padded(data)), offset, data.length))
  offset += padded(data).length
}
const font = join([...directory, ...entries.map(([, data]) => padded(data))])
font.writeUInt32BE((0xb1b0afba - sum(font)) >>> 0, headAt + 8)

writeFileSync(new URL('../src/spatial/caret-font.ts', import.meta.url), `// Made by scripts/make-caret-font.mjs.

/** A letter that is only a text cursor, without any width. */
export const CARET_LETTER = '\\u{10fffd}'
/** A short mark, to find places in a text. */
export const MARK_LETTER = '\\u{10fffc}'
/** Takes the place of a mark without showing anything. */
export const NO_MARK_LETTER = '\\u{10fffb}'

export const CARET_FONT =
  '@font-face{font-family:sc-caret;unicode-range:U+10FFFB-10FFFD;src:url(data:font/ttf;base64,' +
  '${font.toString('base64')})}'
`)
