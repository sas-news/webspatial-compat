// Without a browser, the built package loads and stays off.
import assert from 'node:assert/strict'

const { SpatialCompat } = await import('../dist/index.js')
const controller = await SpatialCompat.initialize({ fallback: 'webxr', showEnterButton: true })
assert.equal(controller.detection.decision, 'ssr')
assert.equal(controller.getState().status, 'disabled')
assert.deepEqual(controller.getScenes(), [])
assert.deepEqual(controller.getCompatibilityIssues(), [])
assert.deepEqual(await controller.start(), { started: false, reason: 'not-eligible' })
await controller.destroy()
assert.equal(controller.getState().status, 'destroyed')
console.log('server: off')
