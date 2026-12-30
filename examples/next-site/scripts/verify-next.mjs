// Operates the built sample in an emulated Quest 2, once per bundler. With
// `dev`, the same against the development servers.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { click, enter, launch, serve, settle, screenshot } from '../../webspatial-site/scripts/harness.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
// `SITE_URL` checks a published copy, `SITE_DIR` one of this sample that was built with other versions.
const folder = bundler => process.env.SITE_DIR ?? `${root}dist-${bundler}`
const dev = process.argv.includes('dev')

async function startDev(bundler, port) {
  // Its own process group, so that the workers end with it.
  const child = spawn(process.execPath, [fileURLToPath(import.meta.resolve('next/dist/bin/next')), 'dev', `--${bundler}`, '-p', port], {
    cwd: root, detached: true, env: { ...process.env, BUNDLER: `dev-${bundler}` }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  await new Promise((resolve, reject) => {
    const read = chunk => { output += chunk; if (/Ready in/.test(output)) resolve() }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('exit', () => reject(new Error(output)))
  })
  return { url: `http://localhost:${port}`, close: () => { try { process.kill(-child.pid) } catch { /* Already gone. */ } } }
}

async function check(bundler, name, body, options) {
  const { browser, page, problems } = await launch(options)
  page.setDefaultTimeout(30000)
  try {
    await body(page)
    // React's development build does not know <model>, which the official SDK renders too.
    // The Pages Router has no icon of the App Router.
    assert.deepEqual(problems.filter(text => !dev || !/unrecognized in this browser|404 \(Not Found\)/.test(text)), [])
    console.log(`ok   ${bundler}: ${name}`)
  } catch (error) {
    process.exitCode = 1
    console.log(`FAIL ${bundler}: ${name}\n${error.stack}\n${problems.join('\n')}`)
  } finally {
    await browser.close()
  }
}

const text = (page, selector) => page.textContent(selector)

async function verify(bundler, port) {
  const site = process.env.SITE_URL ? { url: process.env.SITE_URL, close() {} }
    : dev ? await startDev(bundler, port) : await serve(folder(bundler))
  try {
    if (dev) for (const path of ['/', '/detail/', '/classic/', '/space/', '/motion/']) await fetch(site.url + path)
    else if (!process.env.SITE_URL) {
      const html = readFileSync(`${folder(bundler)}/index.html`, 'utf8')
      assert.match(html, /<section id="server" class="card server">/, 'the server markup is not clean')
      assert.doesNotMatch(html, /enable-xr=|spatialCompatAs=/i)
    }
    await Promise.all([
      check(bundler, 'Server and Client Components, 3D, navigation within the session', async page => {
        await page.goto(site.url)
        await enter(page)
        await settle(page, 25)
        const registered = await page.evaluate(() => {
          const { elements } = window[Symbol.for('webspatial-compat/registry')]
          return ['server', 'client', 'styled', 'reality', 'model'].filter(id => elements.has(document.getElementById(id)))
        })
        assert.deepEqual(registered, ['server', 'client', 'styled', 'reality', 'model'])
        if (process.env.SHOTS) await screenshot(page, `${process.env.SHOTS}/next-${bundler}.png`)
        await click(page, '#count', { lift: 90 })
        assert.equal(await text(page, '#count'), 'Pressed 1 times')
        assert.equal(await text(page, '#taps'), 'Spatial taps: 1')
        await click(page, '#to-detail', { lift: 60 })
        await page.waitForSelector('#detail')
        await settle(page, 12)
        assert.equal(await page.evaluate(() => window.compat.getState().status), 'active')
        await click(page, '#to-home', { lift: 60 })
        await page.waitForSelector('#server')
        await settle(page, 12)
        assert.deepEqual(await page.evaluate(() => window.compat.getCompatibilityIssues()), [])
      }),
      check(bundler, 'Pages Router', async page => {
        await page.goto(`${site.url}/classic/`)
        await enter(page)
        await settle(page)
        await click(page, '#count', { lift: 90 })
        assert.equal(await text(page, '#count'), 'Pressed 1 times')
        assert.equal(await text(page, '#taps'), 'Spatial taps: 1')
      }),
      check(bundler, 'a page asking the core SDK is shown in its spatial version', async page => {
        await page.goto(`${site.url}/space/`)
        assert.equal(await text(page, '#answer'), 'flat version')
        await enter(page)
        await page.waitForFunction(() => [...document.querySelectorAll('iframe[data-spatial-compat-scene]')]
          .some(f => f.contentDocument.querySelector('#answer')?.textContent === 'spatial version'))
      }),
      check(bundler, 'animations of the experimental entry', async page => {
        await page.goto(`${site.url}/motion/`)
        assert.match(await text(page, '#flat'), /flat page/)
        await enter(page)
        await page.waitForFunction(() => {
          const frame = document.querySelector('iframe[data-spatial-compat-scene]')
          return frame?.contentDocument?.querySelector('#state')?.textContent === 'finished' &&
            /80px/.test(frame.contentDocument.querySelector('#moving').style.transform)
        })
      }),
      check(bundler, 'without XR: no button, nothing heavy loaded', async page => {
        let loaded = 0
        page.on('response', async response => {
          if (/\.js/.test(response.url())) loaded += (await response.body().catch(() => '')).includes('WebGLRenderer') ? 1 : 0
        })
        await page.goto(site.url)
        await page.waitForFunction(() => window.compat)
        await settle(page)
        assert.equal(await page.locator('[data-spatial-compat-enter]').count(), 0)
        if (!dev) assert.equal(loaded, 0, 'Three.js is loaded')
      }, { xr: false }),
    ])
  } finally {
    site.close()
  }
}

// Development servers compile while they are used; one at a time.
if (dev) for (const [i, bundler] of ['turbopack', 'webpack'].entries()) await verify(bundler, 3130 + i)
else await Promise.all((process.env.SITE_DIR || process.env.SITE_URL ? ['given site'] : ['turbopack', 'webpack']).map(bundler => verify(bundler)))
