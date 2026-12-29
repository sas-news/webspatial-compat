import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { aim, click, enter, launch, screenshot, serve, settle, trigger, type } from '../../webspatial-site/scripts/harness.mjs'

// SITE_URL checks a deployed copy; SHOTS=<absolute path> saves pictures.
const site = process.env.SITE_URL
  ? { url: process.env.SITE_URL, close() {} }
  : await serve(fileURLToPath(new URL('../dist', import.meta.url)))
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const shot = (page, name) => (shots ? screenshot(page, `${shots}/${name}.png`) : undefined)
const turn = page => page.inputValue('#turn').then(Number)

const checks = {
  async 'flat page: no button, no 3D code, specimen can be turned'({ page }) {
    const loaded = []
    page.on('request', request => loaded.push(request.url()))
    await page.goto(site.url)
    await page.waitForFunction(() => window.compat)
    assert.equal(await page.locator('[data-spatial-compat-enter]').count(), 0)
    await page.click('#pick-garnet')
    assert.match(await page.textContent('.story'), /almandine/)
    const box = await page.locator('.still').boundingBox()
    await page.mouse.move(box.x + 200, box.y + 200)
    await page.mouse.down()
    await page.mouse.move(box.x + 300, box.y + 200, { steps: 4 })
    await page.mouse.up()
    assert.equal(await turn(page), 60)
    if (shots) {
      for (const id of ['pyrite', 'fluorite', 'amethyst', 'garnet']) {
        await page.click(`#pick-${id}`)
        await page.waitForTimeout(300)
        await page.screenshot({ path: `${shots}/flat-${id}.png` })
      }
    }
    assert.deepEqual(loaded.filter(url => /spatial-runtime|GLTF|\.glb/.test(url)), [])
  },

  async 'narrow screens do not scroll sideways'({ page }) {
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto(site.url)
    await page.waitForFunction(() => window.compat)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  },

  async 'space: choose, turn by slider and by hand, leave'({ page }) {
    await page.goto(site.url)
    await enter(page)
    await settle(page, 15)
    assert.equal(await page.locator('.still').isVisible(), false)
    await shot(page, 'space-pyrite')
    await click(page, '#pick-amethyst')
    assert.match(await page.textContent('.story'), /Quartz/)
    await click(page, '#turn', { at: [0.5, 0.5] })
    const slid = await turn(page)
    assert.ok(slid > 140 && slid < 210, `slider ${slid}`)
    await settle(page, 10)
    await shot(page, 'space-amethyst')
    await aim(page, '#specimen', { lift: 330, at: [0.5, 0.65] })
    await settle(page, 3)
    await trigger(page, 1)
    await settle(page, 2)
    await page.evaluate(() => { window.xrDevice.controllers.right.position.x += 0.08 })
    await settle(page)
    await trigger(page, 0)
    await settle(page)
    const dragged = await turn(page)
    assert.ok(dragged - slid >= 30 && dragged - slid <= 60, `dragged from ${slid} to ${dragged}`)
    await page.evaluate(() => window.compat.end())
    await page.waitForFunction(() => !('spatial' in document.documentElement.dataset))
    assert.equal(await page.locator('.still').isVisible(), true)
  },

  async 'space: a label written in a second window appears in the first'({ page }) {
    await page.goto(site.url)
    await enter(page)
    await page.evaluate(() => scrollTo(0, 400))
    await settle(page)
    await click(page, '#write', { lift: 40 })
    await page.waitForFunction(() => window.compat.getScenes()[1]?.visible, null, { timeout: 10000 })
    await settle(page, 10)
    await click(page, '#text', { scene: 1, lift: 80 })
    await settle(page)
    await type(page, ['b', 'e', 'd'])
    await settle(page, 10)
    assert.equal((await page.textContent('#label')).toLowerCase(), 'bed')
    await shot(page, 'space-label')
    await click(page, '#done', { scene: 1 })
    await page.waitForFunction(() => window.compat.getScenes().length === 1)
    assert.equal(await page.evaluate(() => window.compat.getState().status), 'active')
  },

  async 'space: a label page entered by itself leads to the cabinet'({ page }) {
    await page.goto(`${site.url.replace(/\/$/, '')}/label.html?specimen=garnet`)
    await enter(page)
    await settle(page, 10)
    // Closing the tab would end the session.
    await page.evaluate(() => window.close())
    await click(page, '#done')
    await page.waitForFunction(() => window.compat.getScenes().some(({ url, visible }) => visible && /\/\?specimen=garnet$/.test(url)), null, { timeout: 10000 })
    await settle(page, 15)
    assert.equal(await page.evaluate(() => window.compat.getState().status), 'active')
    await shot(page, 'space-from-label')
    const shown = selector => page.frameLocator('iframe[data-spatial-compat-scene]').locator(selector).isVisible()
    assert.deepEqual([await shown('.still'), await shown('.hint.flat')], [false, false])
  },

  async 'space: the text cursor is painted as a letter without width'({ page }) {
    await page.addInitScript(() => {
      const { set } = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true,
        set(url) {
          if (url.startsWith('data:image/svg+xml')) {
            const markup = decodeURIComponent(url.slice(url.indexOf(',') + 1))
            const field = /<input[^>]* id="text"[^>]*>/.exec(markup)
            const shown = field && / (?:value|placeholder)="([^"]*\u{10fffd}[^"]*)"/u.exec(field[0])?.[1]
            if (shown) window.painted = { value: shown, markup }
          }
          set.call(this, url)
        },
      })
    })
    await page.goto(`${site.url.replace(/\/$/, '')}/label.html`)
    await enter(page)
    await settle(page, 10)
    await click(page, '#text', { lift: 80 })
    const shows = value => page.waitForFunction(
      value => window.painted?.value === value.replace('|', '\u{10fffd}'), value, { timeout: 15000 })
      .catch(async () => assert.fail(`${JSON.stringify(await page.evaluate(() => window.painted?.value))} instead of ${value}`))
    await shows('|Beach, after the storm')
    await type(page, [...'will'])
    await shows('will|')
    await type(page, ['bksp'])
    await shows('wil|')
    await click(page, '#text', { lift: 80, at: [0.01, 0.5] })
    await shows('|wil')
    const { plain, marked, ink } = await page.evaluate(async () => {
      const source = /font-family:sc-caret;[^}]*?src:url\(([^)]+)\)/.exec(window.painted.markup)[1]
      document.fonts.add(await new FontFace('sc-caret', `url(${source})`).load())
      const context = document.createElement('canvas').getContext('2d')
      context.font = '40px sans-serif, sc-caret'
      const [plain, marked] = ['wil', 'w\u{10fffd}il'].map(text => context.measureText(text).width)
      context.fillText('\u{10fffd}', 50, 60)
      const { data } = context.getImageData(0, 0, 100, 100)
      const columns = new Set()
      data.forEach((value, i) => { if (i % 4 === 3 && value) columns.add(((i - 3) / 4) % 100) })
      return { plain, marked, ink: [Math.min(...columns), Math.max(...columns)] }
    })
    assert.ok(Math.abs(plain - marked) < 0.01, `${plain} wide, with the cursor ${marked}`)
    assert.ok(ink[0] >= 47 && ink[1] <= 52, `painted from ${ink[0]} to ${ink[1]}`)
  },

  async 'space: a link to another site asks, then leaves for it'({ page }) {
    await page.route('https://github.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>elsewhere</title>' }))
    await page.goto(site.url)
    await enter(page)
    await settle(page, 15)
    /** Presses the notice, which stands between the head and the window. */
    const answer = async (x, y) => {
      await page.evaluate(([x, y]) => {
        const { right } = window.xrDevice.controllers
        const { position: eye } = window.xrDevice
        const [px, py, pz] = window.compat.getScenes()[0].position
        const way = [px - eye.x, py - eye.y, pz - eye.z]
        const length = Math.hypot(...way)
        const distance = Math.min(0.8, length * 0.7)
        right.position.set(eye.x + (x - 0.5) * 0.5, eye.y + (way[1] / length) * distance + (0.5 - y) * 0.21, eye.z + (way[2] / length) * distance + 0.2)
        right.quaternion.set(0, 0, 0, 1)
      }, [x, y])
      await settle(page, 3)
      await shot(page, 'space-leave')
      await trigger(page, 1)
      await settle(page, 2)
      await trigger(page, 0)
      await settle(page)
    }
    const link = 'nav a:last-child'
    await click(page, link)
    await answer(0.8, 0.72)
    assert.equal(await page.evaluate(() => window.compat.getState().status), 'active')
    await click(page, link)
    await answer(0.3, 0.72)
    await page.waitForURL('https://github.com/**')
  },

  async "space: the browser's own button enters"({ page }) {
    await page.addInitScript(() => {
      if (!navigator.xr?.offerSession) return
      const { offerSession } = navigator.xr
      navigator.xr.offerSession = function (...args) {
        window.offered = true
        return offerSession.apply(this, args)
      }
    })
    await page.goto(site.url)
    await page.waitForFunction(() => window.offered, null, { timeout: 15000 })
    await settle(page, 3)
    await page.evaluate(() => window.xrDevice.grantOfferedSession())
    await page.waitForFunction(() => window.compat.getState().status === 'active', null, { timeout: 15000 })
  },
}

const wanted = process.argv[2] ?? ''
const queue = Object.entries(checks).filter(([name]) => name.includes(wanted))
let failed = 0
// Independent browsers; more than this at a time keep each other from working.
await Promise.all(Array.from({ length: Math.max(2, Math.floor(availableParallelism() / 2)) }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, check] = next
    const session = await launch({ xr: name.startsWith('space') })
    try {
      await check(session)
      assert.deepEqual(session.problems, [])
      console.log(`ok   ${name}`)
    } catch (error) {
      failed += 1
      console.log(`FAIL ${name}\n     ${error.message}`)
    } finally {
      await session.browser.close()
    }
  }
}))
site.close()
process.exit(failed ? 1 : 0)
