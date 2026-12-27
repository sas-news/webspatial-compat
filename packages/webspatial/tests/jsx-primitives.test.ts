import { expect, it } from 'vitest'
import { markPrimitive, prepare } from '../src/react/jsx-shared'

it('keeps Model and Reality unwrapped, with their handlers and without the marker', () => {
  const Model = markPrimitive(() => null)
  const onSpatialDrag = () => {}
  expect(prepare(Model, { 'enable-xr': true, src: 'a.glb', onSpatialDrag }))
    .toEqual({ type: Model, props: { src: 'a.glb', onSpatialDrag } })
})
