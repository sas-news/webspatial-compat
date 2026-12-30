import * as official from '@webspatial/react-sdk'
import { askedAsSpatialPage } from '../spatial/registry'
import { officialRuntimeInCharge } from './detect'

const ALIASES: Record<string, string> = {
  Box: 'BoxEntity', Sphere: 'SphereEntity', Cone: 'ConeEntity', Cylinder: 'CylinderEntity',
  Plane: 'PlaneEntity', World: 'SceneGraph',
}

/** What the compatibility runtime really does, with the details it knows of. */
const SUPPORTED: Record<string, readonly string[]> = {
  ...Object.fromEntries([
    'Reality', 'SceneGraph', 'Entity', 'BoxEntity', 'SphereEntity', 'ConeEntity', 'CylinderEntity',
    'PlaneEntity', 'ModelAsset', 'ModelEntity', 'UnlitMaterial', 'AttachmentAsset',
    '-xr-background-material', '-xr-back', '-xr-depth', '-xr-transform',
    'SpatialTapEvent', 'SpatialDragStartEvent', 'SpatialDragEvent', 'SpatialDragEndEvent',
    'SpatialRotateEndEvent', 'SpatialMagnifyEvent', 'SpatialMagnifyEndEvent',
    'useMetrics', 'convertCoordinate', 'initScene', 'useAnimation', 'useEntityAnimation',
    'xrClientDepth', 'xrOffsetBack', 'xrInnerDepth', 'xrOuterDepth',
  ].map(name => [name, []])),
  Model: [
    'autoplay', 'loop', 'source', 'ready', 'currentSrc', 'entityTransform', 'paused', 'duration',
    'playbackRate', 'play', 'pause', 'currentTime', 'stagemode', 'poster', 'loading',
  ],
  Material: ['unlit'],
  AttachmentEntity: ['placement'],
  SpatialRotateEvent: ['constrainedToAxis'],
  WindowScene: ['defaultSize', 'resizability'],
  VolumeScene: ['defaultSize'],
}

/** False on the ordinary page, where nothing is spatial, as without this library. */
function supports(name: string, tokens?: readonly string[]): boolean {
  if (typeof window === 'undefined' || officialRuntimeInCharge() || !askedAsSpatialPage(window)) {
    return official.WebSpatialRuntime.supports(name, tokens)
  }
  const key = ALIASES[name] ?? name
  const known = Object.hasOwn(SUPPORTED, key) ? SUPPORTED[key] : undefined
  return known !== undefined && (tokens ?? []).every(token => known.includes(token))
}

export const WebSpatialRuntime = {
  ...official.WebSpatialRuntime, supports,
} as typeof official.WebSpatialRuntime
