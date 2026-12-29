import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { aim, click, enter, launch, picture, screenshot, serve, settle, trigger, type } from './harness.mjs'

// SITE_URL checks a deployed copy instead of the local build.
const site = process.env.SITE_URL
  ? { url: process.env.SITE_URL, close() {} }
  : await serve(fileURLToPath(new URL('../dist', import.meta.url)))
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const shot = (page, name) => (shots ? screenshot(page, `${shots}/${name}.png`) : undefined)
const text = (page, selector) => page.textContent(selector)
const move = (page, dx, dy, dz, hand = 'right') =>
  page.evaluate(([x, y, z, h]) => {
    const { position } = window.xrDevice.controllers[h]
    position.set(position.x + x, position.y + y, position.z + z)
  }, [dx, dy, dz, hand])

/** On a busy computer any press may last long enough to count as holding a key. */
const ignoreHolding = page => page.evaluate(() => {
  const { setTimeout } = window
  window.holding = false
  window.setTimeout = (task, delay, ...args) =>
    setTimeout(task, delay === 500 && !window.holding ? 1e6 : delay, ...args)
})

/** Presses a button below the first window, by its position along the bar. */
/** `browse`: 0 back, 1 forward, 2 reload, above the window. */
async function pressChrome(page, along, scene = 0, height, browse) {
  await page.evaluate(([x, index, h, button]) => {
    const [px, py, pz] = window.compat.getScenes()[index].position
    const yaw = Math.atan2(-px, -pz)
    const controller = window.xrDevice.controllers.right
    const edge = ((h ?? innerHeight) / 2) * (1.6 / 1360) + 0.045
    const y = button === undefined ? py - edge : py + edge
    if (button !== undefined) x = (-innerWidth / 2) * (1.6 / 1360) + 0.03 + button * 0.058
    controller.position.set(px + x * Math.cos(yaw) + 0.25 * Math.sin(yaw), y, pz - x * Math.sin(yaw) + 0.25 * Math.cos(yaw))
    controller.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2))
  }, [along, scene, height, browse])
  await settle(page, 3)
  await trigger(page, 1)
  await settle(page, 2)
  await trigger(page, 0)
  await settle(page)
}

const inXr = (body, query = '') => async () => {
  const session = await launch()
  try {
    await session.page.goto(site.url + query)
    await enter(session.page)
    await body(session.page)
    assert.deepEqual(session.problems, [])
  } finally {
    await session.browser.close()
  }
}

const words = 'Avatar will find 12 mild jackets'
const FIELDS = {
  plain: `<input value="${words}">`,
  serif: `<input value="${words}" style="font:italic 700 24px serif;letter-spacing:1px">`,
  centred: `<input value="${words}" style="text-align:center;padding:4px 30px">`,
  long: `<input value="${words} ${words} ${words}" style="width:260px">`,
  password: '<input type="password" value="abcdefghijkl">',
  email: '<input type="email" value="someone@example.com">',
  lines: `<textarea rows="4" style="width:240px;font:20px sans-serif">${words}\n${words}</textarea>`,
  rich: `<div contenteditable="true" style="background:#fff">Avatar <b>will find</b> 12 mild jackets</div>`,
}

/** Changes the page and waits until the change is painted in space. */
async function repainted(page, change) {
  const count = () => page.evaluate(() => window.compat.getDiagnostics().captures)
  const before = await count()
  await change()
  await page.waitForFunction(n => window.compat.getDiagnostics().captures >= n, before + 1, { timeout: 15000 })
  // That one may have been under way before the change; the last one has it.
  for (let last = -1, now = await count(), i = 0; last !== now && i < 12; i += 1) {
    await settle(page, 8)
    last = now
    now = await count()
  }
}

/** From a hand at the side, as a visitor does it, not straight in front of the field. */
async function pressInField(page, id) {
  await ignoreHolding(page)
  await repainted(page, () => page.evaluate(([id, markup]) => {
    const box = document.createElement('div')
    box.style.cssText = 'position:absolute;left:340px;top:200px;background:#eee;color:#111;padding:20px'
    box.innerHTML = markup
    const field = box.firstElementChild
    field.id = `kind-${id}`
    field.style.cssText = `font:20px sans-serif;width:400px;box-sizing:border-box;margin:0;${field.style.cssText}`
    document.querySelector('#root').style.display = 'none'
    document.body.append(box)
  }, [id, FIELDS[id]]))
  const wrong = []
  let presses = 0
  for (const wanted of [9, 0]) {
    // Where the page itself sets this place, from a copy of ordinary text.
    const at = await page.evaluate(([id, wanted]) => {
      const field = document.querySelector(`#kind-${id}`)
      const box = field.getBoundingClientRect()
      const style = getComputedStyle(field)
      const own = field.isContentEditable
      const copy = own ? field : document.createElement('div')
      if (!own) {
        for (const name of ['font', 'letterSpacing', 'textAlign', 'padding', 'boxSizing', 'border']) copy.style[name] = style[name]
        Object.assign(copy.style, { position: 'fixed', left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, whiteSpace: field.localName === 'input' ? 'pre' : 'pre-wrap' })
        copy.textContent = field.type === 'password' ? '\u2022'.repeat(field.value.length) : field.value
        document.body.append(copy)
      }
      const range = document.createRange()
      let left = wanted
      const walker = document.createTreeWalker(copy, 4)
      let node = walker.nextNode()
      while (left >= node.length) { left -= node.length; node = walker.nextNode() }
      range.setStart(node, left)
      range.setEnd(node, left + 1)
      const { x, y, height } = range.getClientRects()[0]
      if (!own) copy.remove()
      return [(x + 1 - box.x) / box.width, field.localName === 'input' ? 0.5 : (y + height / 2 - box.y) / box.height]
    }, [id, wanted])
    const selector = `#kind-${id}`
    await aim(page, selector, { at, lift: 0, beside: [0.35, -0.3] })
    await settle(page, 3)
    await trigger(page, 1)
    await settle(page, 4)
    // Pulling the trigger moves the hand.
    await page.evaluate(() => { window.xrDevice.controllers.right.position.x -= 0.009 })
    await settle(page, 3)
    await trigger(page, 0)
    await page.waitForFunction(() => window.compat.locateKey('q'), null, { timeout: 15000 })
    await page.waitForFunction((n) => window.compat.getDiagnostics().events
      .filter(event => event.includes('field pressed')).length >= n, presses += 1, { timeout: 15000 })
    await settle(page, 4)
    const placed = () => page.evaluate(selector => {
      const field = document.querySelector(selector)
      return [field.value ?? field.textContent, field.selectionStart]
    }, selector)
    const [before] = await placed()
    await type(page, ['q'])
    await settle(page, 2)
    const [after] = await placed()
    if (after.length !== before.length + 1 || after.slice(0, wanted) + after.slice(wanted + 1) !== before || after[wanted] !== 'q') {
      wrong.push(`${id} at ${wanted}: ${after}`)
    }
    if (wanted === 9) await shot(page, `field-${id}`)
    await type(page, ['bksp'])
    await settle(page, 2)
  }
  const events = await page.evaluate(() => JSON.stringify(window.compat.getDiagnostics().events))
  assert.deepEqual(wrong, [])
  assert.ok(!events.includes('could not be read'), 'places in the text were read')
}

const checks = {
  'plain browser: no UI, no XR code': async () => {
    const { browser, page, problems } = await launch({ xr: false })
    try {
      const loaded = []
      page.on('request', request => loaded.push(request.url()))
      await page.goto(site.url)
      await page.waitForFunction(() => window.compat)
      assert.equal(await page.locator('[data-spatial-compat-enter]').count(), 0)
      assert.deepEqual(loaded.filter(url => /spatial-runtime|frame-tracking|GLTF|USD/.test(url)), [])
      await page.click('#count')
      assert.equal(await text(page, '#count'), '押した回数 1')
      assert.deepEqual(problems, [])
    } finally {
      await browser.close()
    }
  },

  'official runtime: left alone': async () => {
    const { browser, page } = await launch({
      init: () => {
        Object.defineProperty(navigator, 'userAgent', {
          value: `${navigator.userAgent} WSAppShell/2.0.0 WebSpatial/2.0.0`,
        })
      },
    })
    try {
      await page.goto(site.url)
      await page.waitForFunction(() => window.compat)
      const { detection, status } = await page.evaluate(() => ({
        detection: window.compat.detection, status: window.compat.getState().status,
      }))
      assert.notEqual(detection.decision, 'absent', JSON.stringify(detection))
      assert.equal(await page.locator('[data-spatial-compat-enter]').count(), 0, status)
    } finally {
      await browser.close()
    }
  },

  'buttons, hover and form controls': inXr(async page => {
    await click(page, '#count')
    await click(page, '#count')
    assert.equal(await text(page, '#count'), '押した回数 2')
    await shot(page, 'hover')
    await click(page, '#agree')
    assert.equal(await page.isChecked('#agree'), true)
    await click(page, '#volume', { at: [0.8, 0.5] })
    const volume = Number(await page.inputValue('#volume'))
    assert.ok(volume > 70 && volume < 90, `volume ${volume}`)
  }),

  'spatial tap and drag on an element': inXr(async page => {
    await click(page, '#taps')
    assert.match(await text(page, '#taps'), /\d+, \d+/)
    await aim(page, '#draggable h2')
    await settle(page, 3)
    await trigger(page, 1)
    await settle(page, 2)
    await move(page, 0.1, -0.05, 0.05)
    await settle(page)
    await trigger(page, 0)
    await settle(page)
    const transform = await page.evaluate(() => document.querySelector('#draggable').style.transform)
    const [x, y, z] = transform.match(/-?[\d.]+(?=px)/g).map(Number)
    const px = 1360 / 1.6
    assert.ok(Math.abs(x - 0.1 * px) < 3 && Math.abs(y - 0.05 * px) < 3 && Math.abs(z - 0.05 * px) < 3, transform)
    await shot(page, 'dragged')
  }),

  'two-handed magnify and rotate': inXr(async page => {
    await aim(page, '#draggable h2', { hand: 'left' })
    await aim(page, '#open', { hand: 'right' })
    // Both hands at the same height, 10 cm apart, still on the card.
    await page.evaluate(() => {
      const { left, right } = window.xrDevice.controllers
      left.position.x = right.position.x - 0.05
      left.position.y = right.position.y
      right.position.x += 0.05
    })
    await settle(page, 3)
    await trigger(page, 1, 'left')
    await trigger(page, 1, 'right')
    await settle(page, 2)
    // Twice the distance and a quarter turn, clockwise as seen by the viewer.
    await page.evaluate(() => {
      const { left, right } = window.xrDevice.controllers
      right.position.x = left.position.x
      right.position.y = left.position.y - 0.2
    })
    await settle(page)
    await trigger(page, 0, 'left')
    await trigger(page, 0, 'right')
    await settle(page)
    const transform = await page.evaluate(() => document.querySelector('#draggable').style.transform)
    const [, angle, scale] = transform.match(/rotate\(([-\d.]+)rad\) scale\(([\d.]+)\)/).map(Number)
    assert.ok(Math.abs(angle - Math.PI / 2) < 0.05 && Math.abs(scale - 2) < 0.1, transform)
    assert.equal(await text(page, '#count'), '押した回数 0')
  }),

  'second hand may point past the element': inXr(async page => {
    await aim(page, '#draggable h2', { hand: 'left' })
    await settle(page, 3)
    await trigger(page, 1, 'left')
    await settle(page, 2)
    await page.evaluate(() => {
      const { left, right } = window.xrDevice.controllers
      right.position.set(left.position.x + 0.1, left.position.y, left.position.z)
      right.quaternion.set(0, 0.7071, 0, 0.7071)
    })
    await settle(page, 2)
    await trigger(page, 1)
    await settle(page, 2)
    await move(page, 0.1, 0, 0)
    await settle(page)
    const transform = await page.evaluate(() => document.querySelector('#draggable').style.transform)
    assert.ok(Math.abs(Number(transform.match(/scale\(([\d.]+)\)/)[1]) - 2) < 0.1, transform)
  }),

  'two hands resize a window': inXr(async page => {
    const squeeze = (hand, value) => page.evaluate(([h, v]) =>
      window.xrDevice.controllers[h].updateButtonValue('squeeze', v), [hand, value])
    await aim(page, '.tail', { hand: 'left', lift: 0 })
    await aim(page, '.tail', { hand: 'right', lift: 0 })
    await move(page, 0.1, 0, 0)
    await settle(page, 3)
    await squeeze('left', 1)
    await settle(page, 2)
    await squeeze('right', 1)
    await settle(page, 2)
    await move(page, 0.05, 0, 0)
    await settle(page)
    const { scale } = await page.evaluate(() => window.compat.getScenes()[0])
    assert.ok(Math.abs(scale - 1.5) < 0.05, `scale ${scale}`)
    await squeeze('left', 0)
    await squeeze('right', 0)
    await settle(page, 2)
    await page.evaluate(() => window.compat.end())
    await settle(page)
    await enter(page)
    assert.equal(await page.evaluate(() => window.compat.getScenes()[0].scale), scale)
  }),

  'the headset keyboard types into a field': async () => {
    const { browser, page, problems } = await launch({ init: () => { window.order = [] } })
    const proxy = 'input[data-spatial-compat-root=""]'
    try {
      await page.goto(`${site.url}?keyboard=system`)
      await page.evaluate(() => {
        const { requestSession } = navigator.xr
        navigator.xr.requestSession = async function (...args) {
          const session = await requestSession.apply(this, args)
          for (const type of ['select', 'selectend']) {
            session.addEventListener(type, () => window.order.push(type))
          }
          return session
        }
        for (const type of ['focusin', 'input', 'change', 'focusout']) {
          document.addEventListener(type, ({ target }) => window.order.push(`${type} ${target.id || 'proxy'}`), true)
        }
      })
      await enter(page)
      await page.evaluate(() => { window.order = [] })
      await click(page, '#name')
      // Quest 2: only a field of ours received text, focused by a press of its own.
      assert.deepEqual(await page.evaluate(() => window.order), ['select', 'focusin proxy', 'selectend', 'focusin name'])
      assert.equal(await page.evaluate(() => document.activeElement.id), 'name')
      // While the keyboard is in front, presses belong to it.
      await page.evaluate(() => window.xrDevice.updateVisibilityState('visible-blurred'))
      await aim(page, '#count')
      await trigger(page, 1)
      await page.keyboard.type('漢字')
      await trigger(page, 0)
      await settle(page)
      await shot(page, 'typed')
      const dismiss = async () => {
        await page.evaluate(selector => document.querySelector(selector).blur(), proxy)
        await page.evaluate(() => window.xrDevice.updateVisibilityState('visible'))
        await settle(page, 14)
      }
      await dismiss()
      assert.equal(await page.inputValue('#name'), '漢字')
      assert.equal(await page.locator(proxy).count(), 0)
      const order = await page.evaluate(() => window.order)
      assert.ok(order.indexOf('change name') > 0 && order.indexOf('focusout name') > order.indexOf('change name'), String(order))
      assert.equal(await text(page, '#count'), '押した回数 0')

      // The second time, the first key overwrites; what was there must stay.
      await click(page, '#name')
      const set = value => page.evaluate(([selector, v]) => {
        const field = document.querySelector(selector)
        field.value = v
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }, [proxy, value])
      await set('x')
      await set('xy')
      assert.equal(await page.inputValue('#name'), '漢字xy')
      await dismiss()
      // Erasing from the start works as well.
      await click(page, '#name')
      await set('漢字x')
      await set('漢')
      assert.equal(await page.inputValue('#name'), '漢')
      await dismiss()
      await click(page, '#count')
      assert.equal(await text(page, '#count'), '押した回数 1')
      assert.deepEqual(problems, [])
    } finally {
      await browser.close()
    }
  },

  'a second drag starts where the first one ended': inXr(async page => {
    const position = () => page.evaluate(() =>
      Number(document.querySelector('#draggable').style.transform.match(/-?[\d.]+(?=px)/)[0]))
    const drag = async () => {
      await aim(page, '#draggable h2')
      await settle(page, 3)
      await trigger(page, 1)
      await settle(page, 2)
      await move(page, 0.05, 0, 0)
      await settle(page)
      await trigger(page, 0)
      await settle(page)
    }
    await drag()
    const first = await position()
    await drag()
    assert.ok(first > 30 && Math.abs(await position() - 2 * first) < 4, `${first} ${await position()}`)
  }),

  'erasing without page focus keeps the text': inXr(async page => {
    await page.locator('#name').fill('abc')
    await click(page, '#name')
    await page.evaluate(() => { document.hasFocus = () => false })
    await page.evaluate(() => {
      const field = document.querySelector('input[data-spatial-compat-root=""]')
      field.value = ''
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle(page)
    assert.equal(await page.inputValue('#name'), 'abc')
  }, '?keyboard=system'),

  'the built-in keyboard types where the headset\'s cannot': inXr(async page => {
    const value = () => page.inputValue('#name')
    const open = () => page.evaluate(() => window.compat.locateKey('a') !== null)
    await ignoreHolding(page)
    await page.evaluate(() => {
      document.hasFocus = () => false
      window.order = []
      for (const name of ['focusin', 'input', 'change', 'focusout']) {
        document.addEventListener(name, ({ target }) => window.order.push(`${name} ${target.id || target.localName}`), true)
      }
    })
    await click(page, '#name')
    assert.equal(await open(), true)
    // The headset's keyboard must stay closed.
    assert.equal(await page.locator('input[data-spatial-compat-root=""]').count(), 0)
    // English first; the page is Japanese, so kana follow.
    await type(page, ['q', 'bksp', 'lang', ...'konnnichiha'])
    assert.equal(await value(), 'こんにちは')
    const pitch = angle => page.evaluate(x => {
      window.xrDevice.quaternion.set(Math.sin(x / 2), 0, 0, Math.cos(x / 2))
    }, angle)
    await pitch(-0.45)
    await settle(page, 2)
    await shot(page, 'keyboard')
    await pitch(0)
    await type(page, ['bksp', 'lang', 'a', 'lang', 'shift', 'a', 'b', 'space', '?123'])
    assert.equal(await value(), 'こんにちアAb ')
    await type(page, ['1', '@', 'abc', 'c'])
    assert.equal(await value(), 'こんにちアAb 1@c')

    // Two hands, keys without variants: the second key goes down before the first one is up.
    await type(page, ['d'], 'left', { hold: true })
    await type(page, ['f'], 'right', { hold: true })
    await trigger(page, 0, 'left')
    await trigger(page, 0, 'right')
    await settle(page, 2)
    assert.equal(await value(), 'こんにちアAb 1@cdf')

    await page.evaluate(() => { window.holding = true })
    // Held: letters offer variants, and erasing repeats.
    await type(page, ['s'], 'right', { hold: true })
    await page.waitForTimeout(650)
    await settle(page, 3)
    await shot(page, 'keyboard-popup')
    await trigger(page, 0)
    await settle(page, 2)
    assert.equal(await value(), 'こんにちアAb 1@cdfß')
    await type(page, ['bksp'], 'right', { hold: true })
    await page.waitForFunction(() => document.querySelector('#name').value.length < 12, null, { timeout: 15000 })
    await trigger(page, 0)
    await settle(page, 2)

    await page.evaluate(() => { window.holding = false })
    // Flicking up from the first row reaches its digits, also beyond the board.
    const start = (await value()).length
    await type(page, ['q'], 'right', { hold: true })
    await move(page, 0, 0.3, 0)
    await settle(page, 2)
    await trigger(page, 0)
    await settle(page, 2)
    assert.equal((await value()).slice(start), '1')

    // A press that slides off types nothing.
    const before = await value()
    await type(page, ['f'], 'right', { hold: true })
    await aim(page, '#count')
    await settle(page, 3)
    await trigger(page, 0)
    await settle(page, 2)
    assert.equal(await value(), before)
    assert.equal(await open(), true)
    await type(page, ['close'])
    assert.equal(await open(), false)
    const order = await page.evaluate(() => window.order)
    assert.equal(order[0], 'focusin name')
    assert.deepEqual(order.slice(-2), ['change name', 'focusout name'])
    assert.equal(await text(page, '#count'), '押した回数 0')

    // A press beside the keyboard ends typing and does what it says.
    await click(page, '#name')
    assert.equal(await open(), true)
    await click(page, '#count')
    assert.equal(await open(), false)
    assert.equal(await text(page, '#count'), '押した回数 1')
  }),

  'an ended session is not touched': async () => {
    const { browser, page, problems } = await launch()
    try {
      await page.goto(site.url)
      await page.evaluate(() => {
        window.touched = []
        let ended = false
        const spy = (target, name) => {
          let owner = target
          while (owner && !Object.getOwnPropertyDescriptor(owner, name)) owner = Object.getPrototypeOf(owner)
          const value = owner ? Object.getOwnPropertyDescriptor(owner, name) : null
          Object.defineProperty(target, name, {
            configurable: true,
            get() {
              if (ended) window.touched.push(name)
              return value?.get ? value.get.call(this) : value?.value
            },
          })
        }
        for (const name of ['framebufferWidth', 'framebufferHeight', 'fixedFoveation']) spy(XRWebGLLayer.prototype, name)
        const { requestSession } = navigator.xr
        navigator.xr.requestSession = async function (...args) {
          const session = await requestSession.apply(this, args)
          for (const name of ['frameRate', 'isSystemKeyboardSupported', 'supportedFrameRates', 'enabledFeatures', 'renderState', 'inputSources']) spy(session, name)
          session.addEventListener('end', () => { ended = true })
          return session
        }
      })
      await enter(page)
      await settle(page, 30)
      await pressChrome(page, 0.13)
      await page.waitForFunction(() => window.compat.getState().status === 'ready')
      await settle(page, 45)
      assert.deepEqual(await page.evaluate(() => window.touched), [])
      const report = await text(page, '#report pre')
      assert.match(report, /exit pressed[^]*leaving[^]*page restored[^]*still running/)
      const { framebuffer } = await page.evaluate(() => window.compat.getDiagnostics())
      assert.ok(framebuffer[0] > 0)
      assert.deepEqual(problems, [])
      await page.reload()
      assert.match(await text(page, '#report summary'), /^前回の/)
    } finally {
      await browser.close()
    }
  },

  'one button enters; the room is switched inside': inXr(async page => {
    assert.equal(await page.locator('[data-spatial-compat-enter]').count(), 1)
    const corner = () => page.evaluate(() => {
      const source = window.xrDevice.canvasContainer.querySelector('canvas')
      const copy = document.createElement('canvas')
      copy.width = source.width
      copy.height = source.height
      const context = copy.getContext('2d')
      context.drawImage(source, 0, 0)
      const alpha = (x, y) => context.getImageData(x, y, 1, 1).data[3]
      return [alpha(4, 4), alpha(copy.width / 2, copy.height / 2)]
    })
    await shot(page, 'room')
    assert.deepEqual(await corner(), [0, 255])
    await pressChrome(page, -0.16)
    await shot(page, 'virtual')
    assert.deepEqual(await corner(), [255, 255])
    // The next visit starts the same way.
    await page.evaluate(() => window.compat.end())
    await settle(page)
    await enter(page)
    await settle(page)
    assert.deepEqual(await corner(), [255, 255])
    await click(page, '#count')
    assert.equal(await text(page, '#count'), '押した回数 1')
  }),

  ...Object.fromEntries(Object.keys(FIELDS).map(kind => [`the text cursor goes where it is pressed: ${kind}`, inXr(page => pressInField(page, kind))])),

  'short flicks, the text cursor and carrying the keyboard': inXr(async page => {
    const value = () => page.inputValue('#name')
    const letGo = async () => {
      await trigger(page, 0)
      await settle(page, 2)
    }
    await ignoreHolding(page)
    await click(page, '#name')
    // Just out of the key, where no other key is.
    for (const key of 'qwertyuiop') {
      await type(page, [key], 'right', { hold: true })
      await move(page, 0, 0.026, 0)
      await settle(page, 2)
      await letGo()
    }
    assert.equal(await value(), '1234567890')
    // Between two keys nothing gets lost either.
    await type(page, ['d'], 'right', { hold: true })
    await move(page, 0.0295, 0, 0)
    await settle(page, 2)
    await letGo()
    assert.equal((await value()).length, 11)

    // Where the text is pressed the next letter goes.
    const press = async column => {
      const at = await page.evaluate(index => {
        const field = document.querySelector('#name')
        const style = getComputedStyle(field)
        const context = document.createElement('canvas').getContext('2d')
        context.font = style.font
        const before = context.measureText(field.value.slice(0, index)).width
        return (field.clientLeft + parseFloat(style.paddingLeft) + before) / field.offsetWidth
      }, column)
      await click(page, '#name', { at: [at, 0.5] })
    }
    await press(3)
    assert.notEqual(await page.evaluate(() => window.compat.locateKey('a')), null)
    await type(page, ['a'])
    assert.equal((await value()).slice(0, 6), '123a45')
    assert.equal(await page.evaluate(() => document.querySelector('#name').selectionStart), 4)
    // The page renders the field anew after each letter; the cursor stays.
    await type(page, ['b', 'bksp', 'c'])
    assert.equal((await value()).slice(0, 7), '123ac45')
    await press(0)
    await type(page, ['x'])
    assert.equal((await value()).slice(0, 4), 'x123')
    await shot(page, 'caret')

    // Along the space bar: three characters to the right, and no space.
    const { length } = await value()
    await type(page, ['space'], 'right', { hold: true })
    await move(page, 0.044, 0, 0)
    await settle(page, 2)
    await letGo()
    assert.equal((await value()).length, length)
    await type(page, ['y'])
    assert.equal((await value()).slice(0, 6), 'x123ya')

    // Text longer than the field follows the cursor.
    await type(page, [...'thisisalongertextthanfitsintothefieldofthepage'])
    await settle(page, 4)
    await shot(page, 'caret-long')

    // The bar below carries the keyboard; it opens there the next time.
    const place = () => page.evaluate(() => window.compat.locateKey('g'))
    const near = (a, b) => assert.ok(Math.hypot(...a.map((v, i) => v - b[i])) < 0.01, `${a} is not near ${b}`)
    const before = await place()
    await page.evaluate(() => {
      // Down the board from g through the space bar.
      const [g, s] = ['g', 'space'].map(key => window.compat.locateKey(key))
      const at = s.map((v, i) => v + ((v - g[i]) / 0.108) * 0.06)
      const eye = window.xrDevice.position
      const d = [at[0] - eye.x, at[1] - eye.y, at[2] - eye.z]
      const length = Math.hypot(...d)
      const [pitch, yaw] = [Math.asin(d[1] / length) / 2, Math.atan2(-d[0], -d[2]) / 2]
      const { position, quaternion } = window.xrDevice.controllers.right
      position.set(...at.map((v, i) => v - (d[i] / length) * 0.2))
      quaternion.set(
        Math.cos(yaw) * Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch),
        -Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
    })
    await settle(page, 3)
    await trigger(page, 1)
    await settle(page, 2)
    await move(page, 0.15, 0.1, 0)
    await settle(page, 3)
    await letGo()
    const after = await place()
    assert.ok(after[0] - before[0] > 0.1 && after[1] - before[1] > 0.05, `${before} to ${after}`)
    await type(page, ['close'])
    assert.equal(await place(), null)
    await click(page, '#name')
    near(await place(), after)
  }),

  'every scene closes alone, the last one leaves': inXr(async page => {
    await click(page, '#open')
    await page.waitForFunction(() => window.compat.getScenes()[1]?.visible)
    await settle(page, 3)
    // While both are open, remember where the first one was.
    await aim(page, '#count')
    const place = await page.evaluate(() => {
      const { position, quaternion } = window.xrDevice.controllers.right
      return [[position.x, position.y, position.z], [quaternion.x, quaternion.y, quaternion.z, quaternion.w]]
    })
    await pressChrome(page, 0.13)
    assert.deepEqual(await page.evaluate(() => window.compat.getScenes().map(s => s.visible)), [false, true])
    assert.notEqual(await page.evaluate(() => window.compat.getState().status), 'ready')
    await page.evaluate(([p, q]) => {
      const { position, quaternion } = window.xrDevice.controllers.right
      position.set(...p)
      quaternion.set(...q)
    }, place)
    await settle(page, 2)
    await trigger(page, 1)
    await settle(page, 2)
    await trigger(page, 0)
    await settle(page)
    assert.equal(await text(page, '#count'), '押した回数 0')
    await shot(page, 'first-closed')
    // Like in WebSpatial, the last scene cannot close itself; its button leaves.
    await click(page, '#close', { scene: 1 })
    assert.equal(await page.evaluate(() => window.compat.getScenes()[1].visible), true)
    await pressChrome(page, 0.13, 1, 420)
    await page.waitForFunction(() => window.compat.getState().status === 'ready')
    assert.equal(await text(page, '#count'), '押した回数 0')
  }),

  'closing a page opened in place returns to the first one': inXr(async page => {
    await click(page, 'nav a:first-child')
    await page.waitForFunction(() => window.compat.getScenes()[1]?.visible)
    await settle(page, 3)
    assert.equal(await page.evaluate(() => window.compat.getScenes()[0].visible), false)
    await click(page, '#close', { scene: 1 })
    const scenes = await page.evaluate(() => window.compat.getScenes())
    assert.deepEqual(scenes.map(({ visible }) => visible), [true])
    await click(page, '#count')
    assert.equal(await text(page, '#count'), '押した回数 1')
    // Its own close button leaves, and the ordinary page is still there.
    await pressChrome(page, 0.13)
    await page.waitForFunction(() => window.compat.getState().status === 'ready')
    await settle(page, 20)
    assert.equal(await text(page, '#count'), '押した回数 1')
    assert.match(await text(page, '[data-spatial-compat-enter]'), /^VR$/)
  }),

  'all drawing happens in session frames, after all uploads': async () => {
    const { browser, page, problems } = await launch({
      init: () => {
        const counts = window.glCounts = { draws: 0, outside: 0, late: 0, uploads: 0, lost: 0 }
        let inFrame = false
        let drawn = false
        window.watchFrames = session => {
          const request = session.requestAnimationFrame.bind(session)
          session.requestAnimationFrame = callback => request((time, frame) => {
            inFrame = true
            drawn = false
            try { callback(time, frame) } finally { inFrame = false }
          })
        }
        const prototype = WebGL2RenderingContext.prototype
        const wrap = (name, before) => {
          const original = prototype[name]
          prototype[name] = function (...args) {
            before(args)
            return original.apply(this, args)
          }
        }
        for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced']) {
          wrap(name, () => {
            if (!window.counting) return
            counts.draws += 1
            if (!inFrame) counts.outside += 1
            drawn = true
          })
        }
        for (const name of ['texImage2D', 'texSubImage2D']) {
          wrap(name, args => {
            if (!window.counting || !(args.at(-1) instanceof HTMLCanvasElement)) return
            counts.uploads += 1
            if (drawn && inFrame) counts.late += 1
          })
        }
        addEventListener('webglcontextlost', () => { counts.lost += 1 }, true)
      },
    })
    try {
      await page.goto(site.url)
      await page.evaluate(() => {
        const { requestSession } = navigator.xr
        navigator.xr.requestSession = async function (...args) {
          const session = await requestSession.apply(this, args)
          window.watchFrames(session)
          return session
        }
      })
      await enter(page)
      await page.evaluate(() => { window.counting = true })
      await click(page, '#count')
      await click(page, '#agree')
      const counts = await page.evaluate(() => window.glCounts)
      assert.ok(counts.draws > 100 && counts.uploads >= 4, JSON.stringify(counts))
      assert.equal(counts.outside, 0, JSON.stringify(counts))
      assert.equal(counts.late, 0, JSON.stringify(counts))
      // Leaving must not throw the graphics context away under the browser.
      for (let i = 0; i < 3; i += 1) {
        await page.evaluate(() => window.compat.end())
        await settle(page)
        await enter(page)
      }
      assert.equal(await page.evaluate(() => window.glCounts.lost), 0)
      await click(page, '#count')
      assert.equal(await text(page, '#count'), '押した回数 2')
      assert.deepEqual(problems, [])
    } finally {
      await browser.close()
    }
  },

  'measurements survive a crash of the page': inXr(async page => {
    await settle(page, 30)
    await page.reload()
    assert.match(await text(page, '#report summary'), /^【途中で終了】前回の計測結果: [\d.]+ fps/)
  }),

  'moving a scene is remembered': inXr(async page => {
    const position = () => page.evaluate(() => window.compat.getScenes()[0].position)
    const before = await position()
    await aim(page, '.tail', { lift: 0 })
    await settle(page, 3)
    await page.evaluate(() => window.xrDevice.controllers.right.updateButtonValue('squeeze', 1))
    await settle(page, 2)
    await move(page, 0.3, 0.1, 0)
    await settle(page, 3)
    await page.evaluate(() => window.xrDevice.controllers.right.updateButtonValue('squeeze', 0))
    await settle(page, 2)
    const moved = await position()
    assert.ok(Math.abs(moved[0] - before[0] - 0.3) < 0.02 && Math.abs(moved[1] - before[1] - 0.1) < 0.02, String(moved))
    await page.evaluate(() => window.compat.end())
    await settle(page)
    await enter(page)
    const again = await position()
    assert.ok(again.every((value, i) => Math.abs(value - moved[i]) < 0.02), String(again))
  }),

  'entity tap': inXr(async page => {
    // Box at x = -0.06 m of a container 420 x 200 px and 120 px deep.
    await click(page, '#reality', { at: [0.5 - (0.06 * 1360) / 420, 0.5], lift: 120 })
    await shot(page, 'entity')
    const green = await page.evaluate(() => {
      const source = window.xrDevice.canvasContainer.querySelector('canvas')
      const copy = document.createElement('canvas')
      copy.width = source.width
      copy.height = source.height
      const context = copy.getContext('2d')
      context.drawImage(source, 0, 0)
      const { data } = context.getImageData(0, 0, copy.width, copy.height)
      let count = 0
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - 0x7d) < 12 && Math.abs(data[i + 1] - 0xdc) < 12 && Math.abs(data[i + 2] - 0x5a) < 12) count += 1
      }
      return count
    })
    assert.ok(green > 500, `${green} green pixels`)
  }),

  'scrolling with the thumbstick and by dragging, without scroll events': async () => {
    // A headset may not draw the page, and then sends none.
    const { browser, page, problems } = await launch({
      init: () => {
        window.told = 0
        addEventListener('scroll', event => {
          if (event.isTrusted) event.stopImmediatePropagation()
          else window.told += 1
        }, true)
      },
    })
    try {
      await page.goto(site.url)
      await enter(page)
      const captures = () => page.evaluate(() => window.compat.getScenes()[0].captures)
      await aim(page, '.tail')
      await settle(page, 12)
      const before = await picture(page)
      const painted = await captures()
      await page.evaluate(() => window.xrDevice.controllers.right.updateAxes('thumbstick', 0, 1))
      await settle(page, 12)
      await page.evaluate(() => window.xrDevice.controllers.right.updateAxes('thumbstick', 0, 0))
      await settle(page)
      assert.ok(await page.evaluate(() => scrollY) > 100)
      assert.ok(before !== await picture(page), 'the new position is not shown')
      assert.ok(await captures() - painted <= 3, 'scrolling paints the page over and over')
      assert.ok(await page.evaluate(() => window.told) > 0)
      await shot(page, 'scrolled')

      // Dragging a button downwards takes the page back and does not press it.
      await page.evaluate(() => scrollTo(0, 300))
      await settle(page, 8)
      await aim(page, '.goods button', { lift: 0 })
      await settle(page, 4)
      await trigger(page, 1)
      await settle(page, 3)
      for (let i = 0; i < 6; i += 1) {
        await move(page, 0, -0.03, 0)
        await settle(page, 1)
      }
      await trigger(page, 0)
      await settle(page)
      const y = await page.evaluate(() => scrollY)
      assert.ok(y > 120 && y < 220, `scrolled to ${y}`)
      assert.equal(await text(page, '#bottom'), 'カゴ: 空です')
      await click(page, '.goods button', { lift: 0 })
      assert.equal(await text(page, '#bottom'), 'カゴ: 木の椅子')
      assert.deepEqual(problems, [])
    } finally {
      await browser.close()
    }
  },

  'the scrollbar shows the position and can be dragged': inXr(async page => {
    // `part` of the window's height from its top, on the scrollbar.
    const point = part => page.evaluate(at => {
      const unit = 1.6 / 1360
      const [px, py, pz] = window.compat.getScenes()[0].position
      const yaw = Math.atan2(-px, -pz)
      const x = innerWidth / 2 * unit + 0.024
      const controller = window.xrDevice.controllers.right
      controller.position.set(px + x * Math.cos(yaw) + 0.25 * Math.sin(yaw),
        py + innerHeight * unit * (0.5 - at), pz - x * Math.sin(yaw) + 0.25 * Math.cos(yaw))
      controller.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2))
    }, part)
    const place = () => page.evaluate(() =>
      [scrollY, document.documentElement.scrollHeight - innerHeight])
    await shot(page, 'scrollbar-top')
    await point(0.1)
    await settle(page, 3)
    await trigger(page, 1)
    await settle(page, 2)
    assert.equal((await place())[0], 0, 'holding the thumb moved the page')
    for (const at of [0.3, 0.6, 1.2]) {
      await point(at)
      await settle(page, 2)
    }
    await shot(page, 'scrollbar-end')
    const [end, max] = await place()
    assert.ok(max > 100 && end >= max - 1, `${end} of ${max}`)
    await trigger(page, 0)
    await settle(page, 3)
    await point(0.02)
    await settle(page, 3)
    assert.equal((await place())[0], end, 'moves after letting go')
    await trigger(page, 1)
    await settle(page, 2)
    await trigger(page, 0)
    await settle(page)
    assert.equal((await place())[0], 0, 'pressing the track does not jump there')

    // A page that fits has none; the ray then meets nothing there.
    await page.evaluate(() => { document.body.style.cssText = 'height:100vh;overflow:hidden' })
    await point(0.9)
    await settle(page, 14)
    await trigger(page, 1)
    await settle(page, 2)
    await trigger(page, 0)
    assert.equal((await place())[0], 0)
    await shot(page, 'scrollbar-none')
  }),

  'window.open creates a working second scene': inXr(async page => {
    await click(page, '#open')
    await page.waitForFunction(() => window.compat.getScenes()[1]?.visible)
    await settle(page)
    const [, detail] = await page.evaluate(() => window.compat.getScenes())
    assert.equal(detail.name, 'detail')
    await page.evaluate(() => window.xrDevice.position.set(0, 1.6, 0.8))
    await settle(page)
    await shot(page, 'scenes')
    const frame = page.frames().find(candidate => candidate.url().includes('detail.html'))
    assert.deepEqual(await frame.evaluate(() => [innerWidth, innerHeight]), [520, 420])
    assert.equal(await frame.locator('[data-spatial-compat-enter]').count(), 0)
    await page.evaluate(() => window.xrDevice.position.set(0, 1.6, 0))
    await click(page, '#like', { scene: 1 })
    assert.equal(await frame.textContent('#like'), 'いいね 1')
    await click(page, '#close', { scene: 1 })
    assert.equal(await page.evaluate(() => window.compat.getScenes().length), 1)
  }),

  'target=_blank and same-tab links': inXr(async page => {
    await click(page, '#blank')
    await page.waitForFunction(() => window.compat.getScenes()[1]?.visible)
    await click(page, 'nav a:first-child')
    await page.waitForFunction(() => window.compat.getScenes()[2]?.visible)
    assert.equal(await page.evaluate(() => window.compat.getScenes()[0].visible), false)
    // Leaving VR shows the page that was open in it.
    await Promise.all([
      page.waitForURL(/from=link/),
      page.evaluate(() => void window.compat.end()),
    ])
    assert.equal(await text(page, '#from'), 'from: link')
  }),

  'session end restores the page, and it can start again': inXr(async page => {
    // The hooks checked below really are installed during the session.
    assert.equal(await page.evaluate(() => /\[native code\]/.test(String(window.open))), false)
    await page.evaluate(() => window.compat.end())
    await settle(page)
    const after = await page.evaluate(() => ({
      state: window.compat.getState().status,
      native: [window.open, requestAnimationFrame, Element.prototype.setPointerCapture]
        .every(f => /\[native code\]/.test(Function.prototype.toString.call(f))),
      frames: document.querySelectorAll('iframe').length,
      entities: document.querySelector('#reality').childNodes.length,
      states: document.querySelectorAll('[data-sc-hover],[data-sc-o]').length,
      scenes: window.compat.getScenes().length,
    }))
    assert.deepEqual(after, { state: 'ready', native: true, frames: 0, entities: 0, states: 0, scenes: 0 })
    await page.click('#count')
    assert.equal(await text(page, '#count'), '押した回数 1')
    await enter(page)
    await click(page, '#count')
    assert.equal(await text(page, '#count'), '押した回数 2')
  }),

  'an attachment in the 3D scene is live HTML': inXr(async page => {
    // Its element in the page is only a carrier: aim at where the entity is.
    const press = async selector => {
      const at = await page.evaluate(s => {
        const reality = document.querySelector('#reality').getBoundingClientRect()
        const host = document.querySelector('[data-spatial-compat-attachment]').getBoundingClientRect()
        const box = document.querySelector(s).getBoundingClientRect()
        const x = reality.width / 2 + box.x + box.width / 2 - host.x - host.width / 2
        const y = reality.height / 2 - 0.085 * 1360 + box.y + box.height / 2 - host.y - host.height / 2
        return [x / reality.width, y / reality.height]
      }, selector)
      await click(page, '#reality', { at, lift: 60 + 0.03 * 1360 })
    }
    await page.waitForSelector('#paint', { state: 'attached' })
    await settle(page)
    await shot(page, 'attachment')
    assert.equal(await text(page, '#box-color'), '箱の色 #ff7a45')
    await press('#paint')
    assert.equal(await text(page, '#box-color'), '箱の色 #b48cff')
    // The box behind and the page below stay reachable.
    await click(page, '#count')
    assert.equal(await text(page, '#count'), '押した回数 1')
    await shot(page, 'attachment-pressed')
  }),

  'a page that was told it is flat is opened again as a spatial one': async () => {
    const { browser, page, problems } = await launch()
    try {
      await page.goto(site.url)
      await page.waitForSelector('[data-spatial-compat-enter]')
      await page.click('#count')
      await page.evaluate(() => { window[Symbol.for('webspatial-compat/registry')].toldFlat = true })
      const url = page.url()
      await enter(page)
      await page.waitForFunction(() => window.compat.getScenes()[1]?.visible, null, { timeout: 15000 })
      assert.equal(await page.evaluate(() => window.compat.getScenes()[0].visible), false)
      await click(page, '#count', { scene: 1 })
      assert.equal(await page.frames()[1].textContent('#count'), '押した回数 1')
      // The page in the browser is as it was left, also afterwards.
      await page.evaluate(() => { window.notReloaded = true })
      await page.evaluate(() => window.compat.end())
      await page.waitForTimeout(1500)
      assert.equal(page.url(), url)
      assert.equal(await page.evaluate(() => window.notReloaded), true)
      assert.equal(await text(page, '#count'), '押した回数 1')
      assert.deepEqual(problems, [])
    } finally {
      await browser.close()
    }
  },

  'a page turns its <Model> through entityTransform': inXr(async page => {
    await page.waitForFunction(() => document.querySelector('#model').currentSrc)
    const [ready, first, turned] = await page.evaluate(async () => {
      const model = document.querySelector('#model')
      const loaded = await model.ready
      const start = model.entityTransform.isIdentity
      model.entityTransform = DOMMatrix.fromMatrix(model.entityTransform).rotateSelf(0, 0, 90)
      return [loaded, start, model.entityTransform.b]
    })
    assert.deepEqual([ready, first, Math.round(turned)], [true, true, 1])
    await settle(page)
    await shot(page, 'model-turned')
  }),

  'back, forward and reload above the window': inXr(async page => {
    const browse = async (button, scene) => { await pressChrome(page, 0, scene, undefined, button); await settle(page) }
    const visible = () => page.evaluate(() => window.compat.getScenes().map(scene => scene.visible))
    // Nothing to go back to: the page and the session stay.
    await browse(0, 0)
    assert.deepEqual(await visible(), [true])
    // Steps within the page.
    await page.evaluate(() => { history.pushState(1, '', '?step=1') })
    await settle(page)
    await browse(0, 0)
    await page.waitForFunction(() => location.search === '')
    await browse(1, 0)
    await page.waitForFunction(() => location.search === '?step=1')
    // A page opened in place.
    await click(page, 'nav a:first-child')
    await page.waitForFunction(() => window.compat.getScenes()[1]?.visible)
    await settle(page)
    await shot(page, 'browse')
    await page.evaluate(() => {
      window.old = document.querySelector('iframe[data-spatial-compat-scene]').contentDocument
    })
    await browse(2, 1)
    await page.waitForFunction(() => {
      const { contentDocument } = document.querySelector('iframe[data-spatial-compat-scene]')
      return contentDocument !== window.old && contentDocument.querySelector('#close')
    })
    await page.waitForTimeout(500)
    await settle(page)
    await browse(0, 1)
    assert.deepEqual(await visible(), [true])
    await browse(1, 0)
    await page.waitForFunction(() => window.compat.getScenes()[1]?.visible)
    assert.equal(await page.evaluate(() => window.compat.getState().status), 'active')
  }),

  'a centred panel is whole although it starts below the window': inXr(async page => {
    await repainted(page, () => page.evaluate(() => {
      document.body.style.overflow = 'hidden'
      document.body.innerHTML = `<div style="position:relative;height:100vh;overflow:hidden">
        <div id="centred" style="--xr-back:30;position:absolute;top:50%;left:50%;width:300px;height:500px;
          transform:translate(-50%,-50%);background:#00f">
          <button id="low" style="position:absolute;bottom:0;left:0;width:300px;height:80px;background:#f00;border:0"
            onclick="this.dataset.pressed=1"></button></div></div>`
    }))
    await click(page, '#low', { lift: 30 })
    assert.equal(await page.evaluate(() => document.querySelector('#low').dataset.pressed), '1')
    await shot(page, 'centred')
    // The colour of the button, as it reaches the eye.
    const redIn = shot => page.evaluate(async shot => {
      const image = new Image()
      image.src = shot
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, image.width, image.height)
      let count = 0
      for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) count += 1
      return count
    }, shot)
    let red = 0
    for (let i = 0; i < 10 && red <= 2000; i += 1) {
      if (i) await settle(page, 10)
      red = await redIn(await picture(page))
    }
    assert.ok(red > 2000, `${red} red pixels`)
  }),

  'a slider follows the hand on a plane of its own, and looks the same': inXr(async page => {
    await repainted(page, () => page.evaluate(() => {
      const style = document.createElement('style')
      style.textContent = `#slide{appearance:none;display:block;width:500px;height:8px;margin:60px 40px;background:#888}
        #slide::-webkit-slider-thumb{appearance:none;width:40px;height:40px;background:#f00}`
      document.head.append(style)
      document.body.innerHTML = `<div class="card" style="--xr-back:40;position:absolute;left:300px;top:250px;background:#fff">
        <input id="slide" type="range" value="10"><div id="bar" style="height:30px;width:10%;background:#00f"></div></div>`
      document.querySelector('#slide').oninput = ({ target }) => {
        document.querySelector('#bar').style.width = `${target.value}%`
      }
    }))
    const planes = () => page.evaluate(() => window.compat.getScenes()[0].planes)
    /** Number and middle of the pixels of the handle, and number of those of the bar. */
    const look = async () => page.evaluate(async shot => {
      const image = new Image()
      image.src = shot
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, image.width, image.height)
      let [red, x, y, blue] = [0, 0, 0, 0]
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = data.subarray(i, i + 3)
        if (r > 200 && g < 60 && b < 60) {
          red += 1
          x += (i / 4) % image.width
          y += Math.floor(i / 4 / image.width)
        } else if (b > 200 && r < 60 && g < 60) blue += 1
      }
      return { red, x: x / red, y: y / red, blue }
    }, await picture(page))
    /** What is seen once it no longer changes. */
    const still = async () => {
      let last = await look()
      for (let i = 0; i < 15; i += 1) {
        await settle(page, 10)
        const now = await look()
        if (now.red === last.red && now.blue === last.blue && now.x === last.x) return now
        last = now
      }
      return last
    }
    const first = await still()
    const before = await planes()
    await aim(page, '#slide', { at: [0.1, 0.5] })
    await settle(page, 3)
    await trigger(page, 1)
    await settle(page, 4)
    await aim(page, '#slide', { at: [0.8, 0.5] })
    await page.waitForFunction(n => window.compat.getScenes()[0].planes === n, before + 1)
    const held = await still()
    await shot(page, 'slider-held')
    await trigger(page, 0)
    await page.waitForFunction(n => window.compat.getScenes()[0].planes === n, before)
    const after = await still()
    await shot(page, 'slider-released')
    const seen = JSON.stringify({ first, held, after })
    assert.equal(await page.inputValue('#slide'), '80')
    assert.ok(first.red > 300 && held.x - first.x > 50, seen)
    // One whole handle, although it is larger than the slider's box.
    for (const { red } of [held, after]) assert.ok(Math.abs(red / first.red - 1) < 0.15, seen)
    assert.ok(Math.hypot(held.x - after.x, held.y - after.y) < 1.5, seen)
    // The rest of the page follows while the slider is still held.
    assert.ok(held.blue > first.blue * 4 && Math.abs(held.blue / after.blue - 1) < 0.1, seen)
  }),

  '3D content that scrolls away is not loaded again': inXr(async page => {
    let loads = 0
    page.on('request', request => { if (/\.glb/.test(request.url())) loads += 1 })
    await page.waitForFunction(() => document.querySelector('#model').currentSrc)
    await page.evaluate(() => {
      const space = document.createElement('div')
      space.style.height = '3000px'
      document.querySelector('main').append(space)
    })
    await settle(page)
    loads = 0
    for (const y of [330, 450]) {
      await page.evaluate(top => scrollTo(0, top), y)
      await settle(page, 8)
      await shot(page, `edge-${y}`)
    }
    for (const y of [2500, 0]) {
      await page.evaluate(top => scrollTo(0, top), y)
      await settle(page, 12)
    }
    assert.equal(loads, 0)
    assert.ok(await page.evaluate(() => document.querySelector('#model').currentSrc))
  }),

  'hand tracking input clicks': inXr(async page => {
    await page.evaluate(() => { window.xrDevice.primaryInputMode = 'hand' })
    await settle(page)
    await page.evaluate(() => {
      const { right } = window.xrDevice.hands
      const [x, y, z] = window.compat.getScenes()[0].position
      const box = document.querySelector('#count').getBoundingClientRect()
      const unit = 1.6 / 1360
      right.position.set(x + (box.x + box.width / 2 - innerWidth / 2) * unit, y + (innerHeight / 2 - box.y - box.height / 2) * unit, z + 0.35)
      right.quaternion.set(0, 0, 0, 1)
    })
    await settle(page, 4)
    await page.evaluate(() => window.xrDevice.hands.right.updatePinchValue(1))
    await settle(page, 3)
    await page.evaluate(() => window.xrDevice.hands.right.updatePinchValue(0))
    await settle(page)
    assert.equal(await text(page, '#count'), '押した回数 1')
  }),
}

// Independent browsers; a few at a time keeps software rendering responsive.
const only = process.argv[2]
const queue = Object.entries(checks).filter(([name]) => !only || name.includes(only))
let failed = 0
const workers = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)))
await Promise.all(Array.from({ length: workers }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, check] = next
    try {
      await check()
      console.log(`ok   ${name}`)
    } catch (error) {
      failed += 1
      console.log(`FAIL ${name}\n     ${String(error.stack ?? error).split('\n').slice(0, 12).join('\n     ')}`)
    }
  }
}))
site.close()
process.exitCode = failed ? 1 : 0
