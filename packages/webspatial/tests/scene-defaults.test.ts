import { expect, it } from 'vitest'
import { sceneDefaults } from '../src/spatial/scene-defaults'

it('reads the sizes of new windows from a web app manifest', () => {
  expect(sceneDefaults({})).toEqual({})
  expect(sceneDefaults(null)).toEqual({})
  expect(sceneDefaults({ xr_spatial_scene: 'large' })).toEqual({})
  expect(sceneDefaults({
    xr_spatial_scene: {
      default_size: { width: 500, height: '30cm' },
      resizability: { min_width: 100, minWidth: 5, maxHeight: 900 },
      overrides: { volume_scene: { defaultSize: { width: '1m', depth: '1m' } } },
    },
  })).toEqual({
    window: { defaultSize: { width: 500, height: '30cm' }, resizability: { minWidth: 100, maxHeight: 900 } },
    volume: {
      defaultSize: { width: '1m', height: '30cm', depth: '1m' }, resizability: { minWidth: 100, maxHeight: 900 },
    },
  })
})
