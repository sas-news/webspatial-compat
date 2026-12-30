import {
  BufferGeometry, Color, Float32BufferAttribute, Mesh, PlaneGeometry, ShaderMaterial, Vector2,
} from 'three'

/**
 * What surrounds a window, in metres. The scrollbar and the corner are parts of one
 * line beside the page; they never touch each other.
 */
export const LINE = 0.008
/** From the edge of the page to the middle of the line. */
export const LINE_OFFSET = 0.011
/** The middle of the corner's arc lies this far within the page. */
export const CORNER_INSET = 0.014
/** Between the arc of the corner and the end of the scrollbar. */
export const CORNER_GAP = 0.016

const CAP_STEPS = 8

/** Triangles between the middle and the points around it. */
function fan(points: Array<[number, number]>) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, ...points.flatMap(([x, y]) => [x, y, 0])], 3))
  geometry.setIndex(points.flatMap((_, i) => [0, i + 1, ((i + 1) % points.length) + 1]))
  return geometry
}

/** A line with round ends; one long, to be scaled in height by `setLineLength`. */
export function createLineGeometry() {
  const r = LINE / 2
  const points: Array<[number, number]> = []
  for (const end of [1, -1]) {
    for (let i = 0; i <= CAP_STEPS; i += 1) {
      const angle = (i / CAP_STEPS) * Math.PI + (end > 0 ? 0 : Math.PI)
      points.push([Math.cos(angle) * r, Math.sin(angle) * r])
    }
  }
  return fan(points)
}

/** The bar a window is moved by. */
export function createBarGeometry(width: number, height: number) {
  const r = height / 2
  return fan([1, -1].flatMap(end => Array.from({ length: CAP_STEPS + 1 }, (_, i): [number, number] => {
    const angle = (i / CAP_STEPS - 0.5) * Math.PI + (end > 0 ? 0 : Math.PI)
    return [end * (width / 2 - r) + Math.cos(angle) * r, Math.sin(angle) * r]
  })))
}

/** Scales a line and keeps its ends round. */
export function setLineLength(line: Mesh, length: number) {
  if (line.scale.y === length && line.userData.length === length) return
  line.userData.length = length
  line.scale.y = length
  const position = line.geometry.getAttribute('position')
  const r = LINE / 2
  const middle = Math.max(0, length / 2 - r)
  for (let i = 0; i <= CAP_STEPS * 2 + 1; i += 1) {
    const end = i <= CAP_STEPS ? 1 : -1
    const angle = ((i % (CAP_STEPS + 1)) / CAP_STEPS) * Math.PI + (end > 0 ? 0 : Math.PI)
    position.setY(i + 1, (end * middle + Math.sin(angle) * r) / length)
  }
  position.needsUpdate = true
}

/** A quarter of a circle with round ends, around the lower right corner. */
export function createCornerGeometry() {
  const radius = CORNER_INSET + LINE_OFFSET
  const r = LINE / 2
  const STEPS = 20
  const vertices: number[] = []
  const index: number[] = []
  // Along the arc, and beyond its ends for the caps.
  const across = (x: number, y: number, nx: number, ny: number, half: number) => {
    vertices.push(x - nx * half, y - ny * half, 0, x + nx * half, y + ny * half, 0)
  }
  const cap = (angle: number, direction: 1 | -1, i: number) => {
    const along = r * Math.sin((i / CAP_STEPS) * (Math.PI / 2))
    const [nx, ny] = [Math.cos(angle), Math.sin(angle)]
    across(nx * radius - ny * along * direction, ny * radius + nx * along * direction, nx, ny, Math.sqrt(Math.max(0, r * r - along * along)))
  }
  for (let i = CAP_STEPS; i > 0; i -= 1) cap(-Math.PI / 2, -1, i)
  for (let i = 0; i <= STEPS; i += 1) {
    const angle = (i / STEPS - 1) * (Math.PI / 2)
    across(Math.cos(angle) * radius, Math.sin(angle) * radius, Math.cos(angle), Math.sin(angle), r)
  }
  for (let i = 1; i <= CAP_STEPS; i += 1) cap(0, 1, i)
  for (let i = 0; i + 3 < vertices.length / 3; i += 2) index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geometry.setIndex(index)
  return geometry
}

/** Shows how large a window is going to be, without painting its page. */
export function createOutline() {
  const material = new ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { size: { value: new Vector2(1, 1) }, color: { value: new Color(0xffffff) } },
    vertexShader: `
uniform vec2 size;
varying vec2 at;
void main() {
  at = position.xy * size;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 0.0, 1.0);
}`,
    fragmentShader: `
uniform vec2 size;
uniform vec3 color;
varying vec2 at;
void main() {
  vec2 q = abs(at) - size * 0.5 + ${CORNER_INSET.toFixed(4)};
  float edge = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - ${CORNER_INSET.toFixed(4)};
  float soft = fwidth(edge);
  float inside = 1.0 - smoothstep(-soft, 0.0, edge);
  float border = smoothstep(-0.004 - soft, -0.004, edge);
  gl_FragColor = vec4(color, inside * mix(0.16, 0.95, border));
  #include <colorspace_fragment>
}`,
  })
  const mesh = new Mesh(new PlaneGeometry(1, 1), material)
  // Its size is only known to the shader.
  mesh.frustumCulled = false
  mesh.visible = false
  return mesh
}
