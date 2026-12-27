import { Box3, Vector3 } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { loadUsd } from '../src/spatial/content3d'

const square = (header: string) => `#usda 1.0
(
    ${header}
    upAxis = "Y"
)
def Xform "Root"
{
    def Mesh "Square"
    {
        int[] faceVertexCounts = [4]
        int[] faceVertexIndices = [0, 1, 2, 3]
        point3f[] points = [(0, 0, 0), (100, 0, 0), (100, 100, 0), (0, 100, 0)]
    }
}
`

async function width(header: string) {
  vi.stubGlobal('fetch', async () => new Response(square(header)))
  const object = await loadUsd('https://example.test/square.usda')
  return new Box3().setFromObject(object).getSize(new Vector3()).x
}

afterEach(() => vi.unstubAllGlobals())

it('reads a file without a unit as centimetres', async () => {
  expect(await width('defaultPrim = "Root"')).toBeCloseTo(1)
})

it('keeps the unit a file names', async () => {
  expect(await width('metersPerUnit = 1')).toBeCloseTo(100)
  expect(await width('metersPerUnit = 0.001')).toBeCloseTo(0.1)
})
