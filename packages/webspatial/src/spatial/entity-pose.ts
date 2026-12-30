import type { EntityNode, EntityPose, Vec3 } from './registry'

const DEGREE = Math.PI / 180

export function vector(value: any, fallback: number): Vec3 {
  const [x, y, z] = Array.isArray(value) ? value : [value?.x, value?.y, value?.z]
  return { x: x ?? fallback, y: y ?? fallback, z: z ?? fallback }
}

export function poseOf({ props, pose }: EntityNode): EntityPose {
  return pose ?? {
    position: vector(props.position, 0),
    rotation: vector(props.rotation, 0),
    scale: vector(props.scale, 1),
  }
}

/** Moves the Three object of an entity, if it has one yet. */
export function placeEntity(node: EntityNode) {
  const { object } = node
  if (!object) return
  const { position, rotation, scale } = poseOf(node)
  object.position.set(position.x, position.y, position.z)
  // The SDK hands these to DOMMatrix.rotate(): degrees, around x first. Some of
  // its texts say radians, but no released version does that.
  object.rotation.set(rotation.x * DEGREE, rotation.y * DEGREE, rotation.z * DEGREE, 'ZYX')
  object.scale.set(scale.x, scale.y, scale.z)
}
