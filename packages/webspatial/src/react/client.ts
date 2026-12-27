'use client'

/**
 * What Server Components may use of this package. A client boundary has to name
 * its exports one by one, and they reach the server only as references.
 */
import { jsx, jsxs } from '@webspatial/react-sdk/jsx-runtime'
import type { ElementType, ReactNode } from 'react'
import { prepare } from './jsx-shared'

export {
  AttachmentAsset, AttachmentEntity, Box, BoxEntity, Cone, ConeEntity, Cylinder,
  CylinderEntity, Entity, Material, Model, ModelAsset, ModelEntity, Plane,
  PlaneEntity, Reality, SceneGraph, Sphere, SphereEntity, Texture, UnlitMaterial, World,
} from './reality'

/** Stands for an `enable-xr` element that was written in a Server Component. */
export function SpatialElement(
  { spatialCompatAs, ...rest }: { spatialCompatAs: ElementType; children?: ReactNode },
) {
  const { type, props } = prepare(spatialCompatAs, { ...rest, 'enable-xr': true })
  return ((Array.isArray(rest.children) ? jsxs : jsx) as typeof jsx)(type as 'div', props as object)
}
