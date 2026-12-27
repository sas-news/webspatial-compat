// Makes the models (.glb) and, from them, the pictures for flat screens (.webp).
// Everything is computed here; no outside artwork is used.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const three = join(dirname(createRequire(import.meta.url).resolve('three')), '..')
const out = fileURLToPath(new URL('../public/specimens/', import.meta.url))

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const page = await browser.newPage()
page.on('pageerror', error => { throw error })
await page.route('http://three/**', route => {
  const path = new URL(route.request().url()).pathname
  if (path === '/') {
    return route.fulfill({
      contentType: 'text/html',
      body: '<script type="importmap">{"imports":{"three":"/build/three.module.js","three/addons/":"/examples/jsm/"}}</script>',
    })
  }
  return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(three, path)) })
})
await page.goto('http://three/')

const files = await page.evaluate(async () => {
  const T = await import('three')
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
  const { ConvexGeometry } = await import('three/addons/geometries/ConvexGeometry.js')
  const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js')
  const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js')

  let seed = 7
  const random = (from = 0, to = 1) => {
    seed = (seed * 16807) % 2147483647
    return from + (seed / 2147483647) * (to - from)
  }
  /** One colour per triangle, chosen by where it is. */
  const paint = (geometry, color) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry
    for (const name of Object.keys(flat.attributes)) if (name !== 'position') flat.deleteAttribute(name)
    const { position } = flat.attributes
    const colors = []
    const middle = new T.Vector3()
    const corner = new T.Vector3()
    for (let i = 0; i < position.count; i += 3) {
      middle.set(0, 0, 0)
      for (let j = 0; j < 3; j += 1) middle.add(corner.fromBufferAttribute(position, i + j))
      const c = color(middle.divideScalar(3), i / 3)
      for (let j = 0; j < 3; j += 1) colors.push(c.r, c.g, c.b)
    }
    flat.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    flat.computeVertexNormals()
    return flat
  }
  const place = (geometry, [x, y, z], [rx, ry, rz], size = 1) => geometry.applyMatrix4(new T.Matrix4().compose(
    new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(size, size, size)))
  const mix = (a, b, t) => new T.Color(a).lerp(new T.Color(b), Math.min(1, Math.max(0, t)))
  const mesh = (parts, material) => new T.Mesh(mergeGeometries(parts), new T.MeshStandardMaterial({ vertexColors: true, ...material }))

  const rock = (w, h, d, a, b) => {
    const geometry = new T.IcosahedronGeometry(1, 4)
    const { position } = geometry.attributes
    const v = new T.Vector3()
    const seen = new Map()
    for (let i = 0; i < position.count; i += 1) {
      v.fromBufferAttribute(position, i)
      const key = v.toArray().map(n => n.toFixed(3)).join()
      if (!seen.has(key)) seen.set(key, 1 + Math.sin(v.x * 5 + 1) * 0.06 + Math.sin(v.z * 7) * 0.06 + random(-0.07, 0.07))
      v.multiplyScalar(seen.get(key))
      v.y = Math.max(v.y, -0.55)
      position.setXYZ(i, v.x * w, v.y * h, v.z * d)
    }
    return mesh([paint(geometry, () => mix(a, b, random()))], { roughness: 0.95 })
  }
  /** A clear skin over a solid core: looks like depth and costs almost nothing. */
  const gem = (parts, material = {}) => {
    const core = mesh(parts, { roughness: 0.35, ...material })
    const skin = mesh(parts, { roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.35, side: T.FrontSide })
    skin.geometry = skin.geometry.clone()
    const { position, normal } = skin.geometry.attributes
    for (let i = 0; i < position.count; i += 1) {
      position.setXYZ(i, position.getX(i) + normal.getX(i) * 0.02, position.getY(i) + normal.getY(i) * 0.02, position.getZ(i) + normal.getZ(i) * 0.02)
    }
    return [core, skin]
  }

  /** Flat faces cut into small triangles, so that the colour can change along them. */
  const divide = (geometry, times) => {
    let { array } = (geometry.index ? geometry.toNonIndexed() : geometry).attributes.position
    for (; times; times -= 1) {
      const next = []
      for (let i = 0; i < array.length; i += 9) {
        const [a, b, c] = [0, 3, 6].map(j => [...array.slice(i + j, i + j + 3)])
        const half = (u, v) => u.map((n, k) => (n + v[k]) / 2)
        const [ab, bc, ca] = [half(a, b), half(b, c), half(c, a)]
        next.push(...a, ...ab, ...ca, ...ab, ...b, ...bc, ...ca, ...bc, ...c, ...ab, ...bc, ...ca)
      }
      array = next
    }
    return new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(array, 3))
  }

  const cube = (size, at, turn) => {
    const tones = Array.from({ length: 6 }, () => random(0, 0.35))
    return place(paint(divide(new T.BoxGeometry(1, 1, 1), 3), (p, i) =>
      mix('#c08f2c', '#ffe9a6', 0.35 + p.y * 0.6 + tones[Math.floor(i / 128)])), at, turn, size)
  }
  const pyrite = () => [
    rock(1.15, 0.5, 0.85, '#8d8478', '#5d564e'),
    mesh([
      cube(1.05, [-0.12, 0.72, 0.05], [0.1, 0.5, 0.12]),
      cube(0.62, [0.66, 0.42, 0.2], [0.35, 0.2, -0.3]),
      cube(0.46, [-0.72, 0.36, 0.38], [-0.2, 0.9, 0.25]),
      cube(0.34, [0.34, 0.42, 0.66], [0.5, 0.3, 0.4]),
      cube(0.4, [0.35, 0.4, -0.55], [0.2, 1, 0.5]),
    ], { metalness: 0.8, roughness: 0.32 }),
  ]

  const octahedron = (size, at, turn) => place(
    paint(divide(new T.OctahedronGeometry(1), 3), p => mix('#5b3fb0', '#4fe0b4', 0.55 + p.y * 0.6 + random(-0.05, 0.05))), at, turn, size)
  const fluorite = () => [
    rock(1.1, 0.42, 0.85, '#e4ddd0', '#a99f90'),
    ...gem([
      octahedron(1.02, [-0.05, 0.85, 0], [0.12, 0.35, 0.1]),
      octahedron(0.5, [0.78, 0.4, 0.25], [0.3, 0.1, -0.35]),
      octahedron(0.4, [-0.72, 0.34, 0.4], [-0.2, 0.7, 0.3]),
      octahedron(0.34, [0.2, 0.3, 0.72], [0.4, 0.2, 0.1]),
    ]),
  ]

  const quartz = (height, radius, at, turn) => {
    const tip = radius * 1.5
    const body = new T.CylinderGeometry(radius, radius * 0.92, height, 6, 8, true).translate(0, height / 2, 0)
    const point = new T.ConeGeometry(radius, tip, 6, 4, true).translate(0, height + tip / 2, 0)
    const color = p => mix('#efe6ff', '#6a2fc4', (p.y / (height + tip)) * 1.15 - 0.1 + random(-0.05, 0.05))
    return place(mergeGeometries([paint(body, color), paint(point, color)]), at, turn)
  }
  const amethyst = () => {
    const parts = [
      quartz(1.15, 0.3, [0, 0.1, 0], [0.05, 0.2, 0.04]),
      quartz(0.85, 0.24, [0.36, 0.1, 0.1], [0.12, 0.5, -0.32]),
      quartz(0.8, 0.22, [-0.36, 0.1, 0.08], [0.1, 0.1, 0.36]),
      quartz(0.62, 0.2, [0.05, 0.1, 0.42], [0.5, 0.3, -0.05]),
      quartz(0.7, 0.21, [0.05, 0.1, -0.38], [-0.45, 0.4, 0.05]),
    ]
    for (let i = 0; i < 13; i += 1) {
      const a = (i / 13) * Math.PI * 2
      const lean = random(0.55, 0.85)
      parts.push(quartz(random(0.2, 0.42), random(0.09, 0.15), [Math.cos(a) * 0.62, 0.08, Math.sin(a) * 0.52],
        [Math.sin(a) * lean, random(0, 1), -Math.cos(a) * lean]))
    }
    return [rock(1, 0.4, 0.82, '#7d7484', '#4c4553'), ...gem(parts)]
  }

  const rhombs = (size, at, turn) => {
    const corners = []
    for (const x of [-1, 1]) {
      for (const y of [-1, 1]) for (const z of [-1, 1]) corners.push(new T.Vector3(x, y, z))
      corners.push(new T.Vector3(2 * x, 0, 0), new T.Vector3(0, 2 * x, 0), new T.Vector3(0, 0, 2 * x))
    }
    const geometry = divide(new ConvexGeometry(corners), 2)
    return place(paint(geometry, p => mix('#3a020a', '#a8121f', 0.45 + p.y * 0.28 + random(-0.05, 0.05))), at, turn, size / 2)
  }
  const garnet = () => [
    rock(1.2, 0.5, 0.9, '#b9b6b2', '#6f6d6c'),
    ...gem([
      rhombs(0.92, [-0.1, 0.72, 0.05], [0.25, 0.45, 0.15]),
      rhombs(0.44, [0.82, 0.38, 0.2], [0.5, 0.2, 0.4]),
      rhombs(0.32, [-0.86, 0.32, 0.36], [0.1, 0.8, 0.6]),
      rhombs(0.26, [0.35, 0.34, 0.72], [0.7, 0.3, 0.1]),
    ], { metalness: 0.15, roughness: 0.25 }),
  ]

  const read = blob => new Promise(done => {
    const reader = new FileReader()
    reader.onload = () => done(reader.result.split(',')[1])
    reader.readAsDataURL(blob)
  })
  const size = 480
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.setSize(size * 2, size * 2)
  const world = new T.Scene()
  world.environment = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
  world.environmentIntensity = 0.85
  const sun = new T.DirectionalLight('#fff', 1.6)
  sun.position.set(-2, 4, 3)
  world.add(sun)
  const camera = new T.PerspectiveCamera(24, 1, 0.1, 50)

  const files = []
  for (const [name, make] of Object.entries({ pyrite, fluorite, amethyst, garnet })) {
    const object = new T.Group().add(...make())
    const box = new T.Box3().setFromObject(object)
    object.position.sub(box.getCenter(new T.Vector3()))
    const pivot = new T.Group().add(object)
    const glb = await new GLTFExporter().parseAsync(pivot, { binary: true })
    files.push([`${name}.glb`, await read(new Blob([glb]))])

    const extent = box.getSize(new T.Vector3())
    const width = Math.hypot(extent.x, extent.z)
    const distance = (Math.max(width, extent.y) / 2) / Math.tan(T.MathUtils.degToRad(12)) + width * 0.22
    camera.position.set(0, distance * 0.16, distance)
    camera.lookAt(0, 0, 0)
    world.add(pivot)
    const sheet = document.createElement('canvas')
    sheet.width = size * 6
    sheet.height = size * 4
    const context = sheet.getContext('2d')
    context.imageSmoothingQuality = 'high'
    for (let i = 0; i < 24; i += 1) {
      pivot.rotation.y = (i / 24) * Math.PI * 2
      renderer.render(world, camera)
      context.drawImage(renderer.domElement, (i % 6) * size, Math.floor(i / 6) * size, size, size)
    }
    // The buttons repeat it in every image of the page, so theirs is small.
    const icon = document.createElement('canvas')
    icon.width = icon.height = 120
    const small = icon.getContext('2d')
    small.imageSmoothingQuality = 'high'
    small.drawImage(sheet, 0, 0, size, size, 0, 0, 120, 120)
    files.push([`${name}-icon.webp`, await read(await new Promise(done => icon.toBlob(done, 'image/webp', 0.85)))])
    world.remove(pivot)
    files.push([`${name}.webp`, await read(await new Promise(done => sheet.toBlob(done, 'image/webp', 0.82)))])
  }
  return files
})
for (const [name, data] of files) {
  writeFileSync(out + name, Buffer.from(data, 'base64'))
  console.log(name, `${Math.round(data.length * 0.75 / 1024)} KB`)
}
await browser.close()
