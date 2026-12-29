// Drives a built site in Chromium with an emulated Quest 2 (IWER). This checks
// the code in a real browser engine; it is not a substitute for the headset.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, normalize } from 'node:path'
import { chromium } from '@playwright/test'

const require = createRequire(import.meta.url)
const iwer = readFileSync(join(require.resolve('iwer'), '../../build/iwer.min.js'), 'utf8')
const TYPES = {
  '.html': 'text/html', '.txt': 'text/plain', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.glb': 'model/gltf-binary',
}

export function serve(directory) {
  const server = http.createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname))
    let file = join(directory, path)
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    // Single-page sites route unknown extensionless paths to their entry.
    if (!existsSync(file) && !extname(path)) file = join(directory, 'index.html')
    if (!existsSync(file)) return response.writeHead(path === '/favicon.ico' ? 204 : 404).end()
    response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream')
    createReadStream(file).pipe(response)
  })
  return new Promise(resolve => {
    server.listen(0, () => resolve({
      url: `http://localhost:${server.address().port}`,
      close: () => server.close(),
    }))
  })
}

export async function launch({ xr = true, viewport = { width: 1280, height: 800 }, init } = {}) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  const page = await browser.newPage({ viewport })
  page.setDefaultTimeout(6000)
  const problems = []
  page.on('pageerror', error => problems.push(`pageerror: ${error.stack ?? error.message}`))
  page.on('console', message => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  if (init) await page.addInitScript(init)
  if (xr) {
    await page.addInitScript(`${iwer};(() => {
      if (window.top !== window) return
      const device = window.xrDevice = new IWER.XRDevice(IWER.metaQuest2)
      device.installRuntime({ polyfillLayers: false, forceInstall: true })
      device.stereoEnabled = false
      device.fovy = 1.1
      device.position.set(0, 1.6, 0)
      device.controllers.left.position.set(-0.3, 0.6, 0.2)
      device.controllers.right.position.set(0.3, 0.6, 0.2)
      // The emulator shows its canvas inside the page; a headset does not.
      device.canvasContainer.setAttribute('data-spatial-compat-root', '')
      device.canvasContainer.style.pointerEvents = 'none'
      const { getContext } = HTMLCanvasElement.prototype
      HTMLCanvasElement.prototype.getContext = function (type, options) {
        return getContext.call(this, type, /webgl/.test(type) ? { ...options, preserveDrawingBuffer: true } : options)
      }
    })()`)
  }
  return { browser, page, problems }
}

/** Presses the entry button and waits until the page is visible in space. */
export async function enter(page) {
  await page.click('[data-spatial-compat-enter]')
  await page.waitForFunction(() => window.compat?.getScenes()[0]?.visible, null, { timeout: 15000 })
}

/** Lets React render, the mirror refresh and some XR frames pass. */
export const settle = (page, frames = 6) => page.evaluate(async count => {
  for (let i = 0; i < count; i += 1) {
    await new Promise(done => setTimeout(done, 40))
    // On a busy computer frames take longer; input shorter than one is lost.
    await Promise.race([
      new Promise(done => requestAnimationFrame(done)),
      new Promise(done => setTimeout(done, 1000)),
    ])
  }
}, frames)

/** What the headset shows, as a data URL. */
export const picture = page => page.evaluate(() =>
  window.xrDevice.canvasContainer.querySelector('canvas').toDataURL('image/png'))

export async function screenshot(page, path) {
  const data = await picture(page)
  const { writeFileSync } = await import('node:fs')
  writeFileSync(path, Buffer.from(data.split(',')[1], 'base64'))
}

/**
 * Points a controller straight at an element from 25 cm in front of its plane.
 * `scene` is the index in getScenes(); `at` is a fraction of the element's box.
 * `beside` moves the hand to the side by metres, still pointing at the same place.
 */
export const aim = (page, selector, { hand = 'right', scene = 0, at = [0.5, 0.5], lift, beside } = {}) =>
  page.evaluate(({ selector, hand, scene, at, lift, beside }) => {
    const state = window.compat.getScenes()[scene]
    const frames = [...document.querySelectorAll('iframe[data-spatial-compat-scene]')]
    const win = frames.find(f => f.contentWindow.location.href === state.url && f.dataset.spatialCompatScene === state.name)
      ?.contentWindow ?? window
    const element = win.document.querySelector(selector)
    const box = element.getBoundingClientRect()
    let depth = lift ?? 0
    if (lift === undefined) {
      for (let e = element; e; e = e.parentElement) {
        if (e.matches('.card, .badge')) depth += parseFloat(win.getComputedStyle(e).getPropertyValue('--xr-back')) || 0
      }
    }
    const unit = (1.6 / 1360) * state.scale
    const x = (box.x + box.width * at[0] - win.innerWidth / 2) * unit
    const y = (win.innerHeight / 2 - box.y - box.height * at[1]) * unit
    const [px, py, pz] = state.position
    const yaw = Math.atan2(-px, -pz) // Scenes face the viewer at the origin.
    const place = z => [px + x * Math.cos(yaw) + z * Math.sin(yaw), py + y, pz - x * Math.sin(yaw) + z * Math.cos(yaw)]
    const controller = window.xrDevice.controllers[hand]
    controller.position.set(...place(depth * unit + 0.25))
    controller.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2))
    if (!beside) return
    const target = place(depth * unit)
    const from = place(depth * unit + 0.5)
    from[0] += beside[0]
    from[1] += beside[1]
    const [dx, dy, dz] = target.map((v, i) => v - from[i])
    const [p, w] = [Math.asin(dy / Math.hypot(dx, dy, dz)) / 2, Math.atan2(-dx, -dz) / 2]
    controller.position.set(...from)
    controller.quaternion.set(
      Math.cos(w) * Math.sin(p), Math.sin(w) * Math.cos(p), -Math.sin(w) * Math.sin(p), Math.cos(w) * Math.cos(p))
  }, { selector, hand, scene, at, lift, beside })

export const trigger = (page, value, hand = 'right') =>
  page.evaluate(([v, h]) => window.xrDevice.controllers[h].updateButtonValue('trigger', v), [value, hand])

export async function click(page, selector, options) {
  await aim(page, selector, options)
  await settle(page, 3)
  await trigger(page, 1, options?.hand)
  await settle(page, 2)
  await trigger(page, 0, options?.hand)
  await settle(page)
}
/** Presses keys of the keyboard in the scene, by their names. */
export async function type(page, labels, hand = 'right', { hold = false } = {}) {
  for (const label of labels) {
    const found = await page.evaluate(([l, h]) => {
      const at = window.compat.locateKey(l)
      if (!at) return false
      // From the viewer's head, so that the ray meets the tilted board.
      const eye = window.xrDevice.position
      const [x, y, z] = [at[0] - eye.x, at[1] - eye.y, at[2] - eye.z]
      const length = Math.hypot(x, y, z)
      const pitch = Math.asin(y / length) / 2
      const yaw = Math.atan2(-x, -z) / 2
      const controller = window.xrDevice.controllers[h]
      controller.position.set(at[0] - (x / length) * 0.2, at[1] - (y / length) * 0.2, at[2] - (z / length) * 0.2)
      controller.quaternion.set(
        Math.cos(yaw) * Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch),
        -Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
      return true
    }, [label, hand])
    if (!found) throw new Error(`no key ${label}`)
    await settle(page, 2)
    // Within the page: on a busy computer a press would else count as a long one.
    await page.evaluate(async ([h, held]) => {
      const { controllers } = window.xrDevice
      const frames = async () => {
        for (let i = 0; i < 2; i += 1) await new Promise(done => requestAnimationFrame(done))
      }
      controllers[h].updateButtonValue('trigger', 1)
      await frames()
      if (held) return
      controllers[h].updateButtonValue('trigger', 0)
      await frames()
    }, [hand, hold])
    if (hold) return
  }
}
