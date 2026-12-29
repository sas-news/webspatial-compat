import { MARK_LETTER, NO_MARK_LETTER } from './caret-font'

/**
 * The places between the characters of a text, and the text with a mark at each.
 * The marks change how letters join, so they are compared with ones that do not show.
 */
export function markText(text: string) {
  const offsets = [0]
  const Segmenter = Intl.Segmenter as typeof Intl.Segmenter | undefined
  const characters = Segmenter
    ? Array.from(new Segmenter().segment(text), ({ segment }) => segment)
    : [...text]
  for (const character of characters) offsets.push(offsets.at(-1)! + character.length)
  return {
    offsets,
    /** `text` may be a piece of the whole that begins at `start`. */
    marked(piece: string, start: number, visible: boolean): string {
      const mark = visible ? MARK_LETTER : NO_MARK_LETTER
      let out = start === 0 ? mark : ''
      let from = 0
      for (const offset of offsets) {
        const at = offset - start
        if (at <= 0 || at > piece.length) continue
        out += piece.slice(from, at) + mark
        from = at
      }
      return out + piece.slice(from)
    },
  }
}

interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** Centres of the marks that only show in the second image, in reading order. */
export function findMarks(plain: Pixels, marked: Pixels, em: number): Array<{ x: number; y: number }> {
  const { width, height } = marked
  const differs = (x: number, y: number) => {
    const at = (y * width + x) * 4
    let apart = 0
    for (let i = 0; i < 4; i += 1) apart += Math.abs(plain.data[at + i]! - marked.data[at + i]!)
    return apart > 90
  }
  const lines: Array<{ top: number; bottom: number; columns: Set<number>; rows: number[][] }> = []
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!differs(x, y)) continue
      let line = lines.at(-1)
      // A letter can hide the middle of a mark; lines are further apart than that.
      if (!line || y - line.bottom > em * 0.3) lines.push(line = { top: y, bottom: y, columns: new Set(), rows: [] })
      line.bottom = y
      line.columns.add(x)
      ;(line.rows[y - line.top] ??= []).push(x)
    }
  }
  return lines.flatMap(({ top, bottom, columns, rows }) => {
    // Italics slant the marks as well: what counts is the middle of the letters below.
    const mean = (row: number[] | undefined) => (row ? row.reduce((a, b) => a + b, 0) / row.length : NaN)
    const slope = (mean(rows[1]) - mean(rows[rows.length - 2])) / (rows.length - 3)
    const slant = slope > 0.1 && slope < 0.5 ? slope * em * 0.44 : 0
    const found: Array<{ x: number; y: number }> = []
    let from = -1
    for (let x = 0; x <= width; x += 1) {
      if (columns.has(x)) {
        if (from < 0) from = x
      } else if (from >= 0) {
        found.push({ x: (from + x) / 2 - slant, y: (top + bottom + 1) / 2 })
        from = -1
      }
    }
    return found
  })
}
