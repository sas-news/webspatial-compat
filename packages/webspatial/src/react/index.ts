/**
 * Drop-in for `@webspatial/react-sdk`. Everything not listed here is the
 * official export, and with an official runtime present so is everything else.
 */
import { createElement as reactCreateElement, useState } from 'react'
import type { ElementType } from 'react'
import * as official from '@webspatial/react-sdk'
import { POINTS_PER_METER, getRegistry } from '../spatial/registry'
import type { SceneConfig, Vec3 } from '../spatial/registry'
import { officialRuntimeInCharge } from './detect'
import { prepare } from './jsx-shared'

export * from '@webspatial/react-sdk'
export {
  AttachmentAsset, AttachmentEntity, Box, BoxEntity, Cone, ConeEntity, Cylinder,
  CylinderEntity, Entity, Material, Model, ModelAsset, ModelEntity, Plane,
  PlaneEntity, Reality, SceneGraph, Sphere, SphereEntity, Texture, UnlitMaterial, World,
} from './reality'
export { WebSpatialRuntime } from './supports'
export { useSpatialSession } from './spatialized'

/** Remembers the configuration for the next `window.open(url, name)` in VR. */
export const initScene: typeof official.initScene = (name, callback, options) => {
  if (typeof window === 'undefined' || officialRuntimeInCharge()) {
    return official.initScene(name, callback, options)
  }
  const { sceneConfigs, sceneDefaults } = getRegistry(window)
  const type = options?.type ?? 'window'
  const previous = sceneConfigs.get(name) ?? {
    type,
    ...sceneDefaults[type],
    defaultSize: {
      ...(type === 'volume'
        ? { width: '0.94m', height: '0.94m', depth: '0.94m' }
        : { width: 1280, height: 720 }),
      ...sceneDefaults[type]?.defaultSize,
    },
  }
  sceneConfigs.set(name, {
    ...callback(previous as Parameters<typeof callback>[0]) as SceneConfig,
    ...(options ? { type } : {}),
  })
}

type MetricOptions = { worldScalingCompensation?: 'scaled' | 'unscaled' }

const compatMetrics = {
  pointToPhysical: (value: number, options?: MetricOptions) => value / ratio(options),
  physicalToPoint: (value: number, options?: MetricOptions) => value * ratio(options),
}

function ratio(options?: MetricOptions) {
  if (options?.worldScalingCompensation === 'unscaled') return POINTS_PER_METER
  return getRegistry(window).session?.pointsPerMeter ?? POINTS_PER_METER
}

export const useMetrics: typeof official.useMetrics = () => {
  const [compat] = useState(() => !officialRuntimeInCharge())
  // The choice is fixed per component instance, so hook order stays stable.
  return compat
    ? (compatMetrics as ReturnType<typeof official.useMetrics>)
    : official.useMetrics()
}

export const convertCoordinate: typeof official.convertCoordinate = async (position, targets) => {
  const session = typeof window === 'undefined' ? null : getRegistry(window).session
  if (!session || officialRuntimeInCharge()) return official.convertCoordinate(position, targets)
  const converted = session.convertCoordinate(position as Vec3, targets.from, targets.to)
  if (!converted) {
    throw new official.WebSpatialRuntimeError(
      'convertCoordinate',
      'convertCoordinate: from or to is not a valid coordinate convertible',
    )
  }
  return converted
}

/** Classic JSX transform. */
export const createElement = ((type: ElementType, props: any, ...children: any[]) => {
  const next = prepare(type, props)
  return officialRuntimeInCharge()
    ? (official.createElement as typeof reactCreateElement)(type, props, ...children)
    : reactCreateElement(next.type, next.props, ...children)
}) as unknown as typeof official.createElement
