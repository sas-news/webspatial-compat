import {
  CircleGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
} from 'three'
import type { Object3D } from 'three'

const ACCENT = 0x2f81f7
const HAND = 0xb8c4d4
const JOINTS = 25

/** Shared shapes of the rays, cursors, controllers and hands. */
export class PointerVisuals {
  private readonly ray = new CylinderGeometry(0.0009, 0.0022, 1, 8, 1, true)
    .rotateX(-Math.PI / 2)
    .translate(0, 0, -0.5)
  private readonly dot = new CircleGeometry(0.0065, 32)
  private readonly rim = new RingGeometry(0.0065, 0.0105, 32)
  private readonly grip = new CylinderGeometry(0.014, 0.018, 0.11, 16).rotateX(Math.PI / 2.6)
  private readonly joint = new SphereGeometry(1, 10, 8)
  private readonly rayMaterial = new MeshBasicMaterial({
    color: ACCENT, transparent: true, opacity: 0.75, depthWrite: false,
  })
  private readonly bodyMaterial = new MeshBasicMaterial({ color: HAND })

  createRay() {
    const mesh = new Mesh(this.ray, this.rayMaterial)
    mesh.renderOrder = 99_000
    return mesh
  }

  /** White with a coloured rim: visible on light and on dark pages. */
  createCursor() {
    const material = (color: number) =>
      new MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true })
    const cursor = new Group()
    const dot = new Mesh(this.dot, material(0xffffff))
    const rim = new Mesh(this.rim, material(ACCENT))
    dot.renderOrder = rim.renderOrder = 100_000
    cursor.add(rim, dot)
    cursor.visible = false
    return {
      cursor,
      setPressed(pressed: boolean) {
        dot.material.color.set(pressed ? ACCENT : 0xffffff)
        rim.material.color.set(pressed ? 0xffffff : ACCENT)
      },
      dispose() {
        dot.material.dispose()
        rim.material.dispose()
      },
    }
  }

  createGrip() {
    return new Mesh(this.grip, this.bodyMaterial)
  }

  /** `hand` is three's hand space, whose children follow the tracked joints. */
  createHand(hand: Object3D & { joints?: Record<string, Object3D & { jointRadius?: number }> }) {
    const mesh = new InstancedMesh(this.joint, this.bodyMaterial, JOINTS)
    mesh.frustumCulled = false
    const matrix = new Matrix4()
    return {
      mesh,
      update() {
        let count = 0
        for (const joint of Object.values(hand.joints ?? {})) {
          if (!joint.visible || count >= JOINTS) continue
          const radius = joint.jointRadius ?? 0.008
          mesh.setMatrixAt(count, matrix.copy(joint.matrix).scale(
            { x: radius, y: radius, z: radius } as never,
          ))
          count += 1
        }
        mesh.count = count
        mesh.instanceMatrix.needsUpdate = true
      },
    }
  }

  dispose() {
    for (const shape of [this.ray, this.dot, this.rim, this.grip, this.joint]) shape.dispose()
    this.rayMaterial.dispose()
    this.bodyMaterial.dispose()
  }
}
