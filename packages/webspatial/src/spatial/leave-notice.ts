import {
  CanvasTexture, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Ray, SRGBColorSpace,
} from 'three'
import type { Vector3 } from 'three'

/** Metres, and pixels per metre. */
const WIDTH = 0.5
const HEIGHT = 0.21
const DENSITY = 2200
const ORDER = 95_000
/** Left, top, width and height, as parts of the panel. */
const BUTTONS = {
  leave: [0.05, 0.55, 0.56, 0.33],
  stay: [0.65, 0.55, 0.3, 0.33],
} as const

export type NoticeAction = keyof typeof BUTTONS | 'none'

/** Asks before a link to another site, which cannot be shown in space, ends the session. */
export class LeaveNotice {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>
  readonly texture: CanvasTexture
  url: URL | null = null
  private readonly canvas: HTMLCanvasElement
  private hovered: NoticeAction = 'none'
  private readonly inverse = new Matrix4()
  private readonly local = new Ray()

  constructor(document: Document) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = WIDTH * DENSITY
    this.canvas.height = HEIGHT * DENSITY
    const texture = this.texture = new CanvasTexture(this.canvas)
    texture.colorSpace = SRGBColorSpace
    texture.generateMipmaps = false
    texture.minFilter = LinearFilter
    this.mesh = new Mesh(
      new PlaneGeometry(WIDTH, HEIGHT),
      // Models reach out of their window; the question stays in front of them.
      new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false }),
    )
    this.mesh.renderOrder = ORDER
    this.mesh.visible = false
  }

  /** Between the visitor and the window with the link. */
  show(url: URL, head: Vector3, target: Vector3) {
    this.url = url
    this.hovered = 'none'
    this.draw()
    const { position } = this.mesh
    position.copy(target).sub(head)
    position.setLength(Math.min(0.8, position.length() * 0.7)).add(head)
    this.mesh.lookAt(head)
    this.mesh.updateMatrixWorld()
    this.mesh.visible = true
  }

  hide() {
    this.url = null
    this.mesh.visible = false
  }

  hit(ray: Ray): { action: NoticeAction; distance: number } | null {
    if (!this.mesh.visible) return null
    const { origin, direction } = this.local.copy(ray)
      .applyMatrix4(this.inverse.copy(this.mesh.matrixWorld).invert())
    const distance = -origin.z / direction.z
    if (!(distance > 0)) return null
    const x = (origin.x + direction.x * distance) / WIDTH + 0.5
    const y = 0.5 - (origin.y + direction.y * distance) / HEIGHT
    if (x < 0 || x > 1 || y < 0 || y > 1) return null
    const found = (Object.keys(BUTTONS) as (keyof typeof BUTTONS)[]).find(name => {
      const [left, top, width, height] = BUTTONS[name]
      return x >= left && x <= left + width && y >= top && y <= top + height
    })
    return { action: found ?? 'none', distance }
  }

  /** The button to light up. */
  point(action: NoticeAction) {
    if (!this.mesh.visible || action === this.hovered) return
    this.hovered = action
    this.draw()
  }

  private draw() {
    const { canvas: { width, height }, url } = this
    const context = this.canvas.getContext('2d')!
    const box = (x: number, y: number, w: number, h: number, radius: number, color: string) => {
      context.fillStyle = color
      context.beginPath()
      context.roundRect(x, y, w, h, radius)
      context.fill()
    }
    const write = (text: string, x: number, y: number, weight: number, size: number, room: number) => {
      context.font = `${weight} ${size}px system-ui, sans-serif`
      context.fillStyle = '#fff'
      context.fillText(text, x, y, room)
    }
    context.clearRect(0, 0, width, height)
    box(0, 0, width, height, 44, '#202a30')
    context.textBaseline = 'middle'
    context.textAlign = 'left'
    const edge = width * 0.05
    write(url?.host ?? '', edge, height * 0.2, 700, 56, width - 2 * edge)
    write('This site can only open outside of VR.', edge, height * 0.39, 400, 42, width - 2 * edge)
    context.textAlign = 'center'
    for (const [name, text] of [['leave', 'Leave VR and open'], ['stay', 'Stay']] as const) {
      const [left, top, w, h] = BUTTONS[name]
      const lit = this.hovered === name
      box(left * width, top * height, w * width, h * height, 28,
        name === 'leave' ? (lit ? '#3b8fff' : '#1f6fe0') : lit ? '#5d6c77' : '#3f4a52')
      write(text, (left + w / 2) * width, (top + h / 2) * height, 600, 46, w * width * 0.9)
    }
    this.texture.needsUpdate = true
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.texture.dispose()
  }
}
