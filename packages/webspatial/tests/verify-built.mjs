// The entry that every visitor loads must not pull in Three.js, React or the XR code.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const read = path => readFileSync(new URL(`../dist/${path}`, import.meta.url), 'utf8')
const main = read('index.js')
const lazy = main.match(/import\(["']\.\/(chunks\/spatial-runtime-[^"']+\.js)["']\)/)
assert(lazy, 'the XR code is not loaded lazily')

const eager = new Set()
const follow = path => {
  if (eager.has(path)) return
  eager.add(path)
  const source = read(path)
  assert(!/(from|import)\s*["'](three|react|@webspatial|#official)/.test(source), `${path} is not light`)
  for (const [, file] of source.matchAll(/(?:from|import)\s*["']\.\/(?:chunks\/)?([^"']+)["']/g)) {
    follow(`chunks/${file}`)
  }
}
follow('index.js')
assert(!eager.has(lazy[1]))

const three = readdirSync(new URL('../dist/chunks/', import.meta.url))
  .filter(name => name.endsWith('.js') && /["']three["']/.test(read(`chunks/${name}`)))
assert.deepEqual(three.map(name => `chunks/${name}`), [lazy[1]])
console.log(`loaded by every visitor: ${[...eager].join(', ')}`)
