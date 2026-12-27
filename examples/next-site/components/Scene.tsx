'use client'

import { Box, Entity, Material, Model, Reality, Sphere, World } from '@webspatial/react-sdk'

const base = process.env.BASE_PATH ?? ''

export function Scene() {
  return (
    <div style={{ display: 'flex', gap: 24 }}>
      <Reality id="reality" className="reality">
        <Material id="box" type="unlit" color="#ff7a45" />
        <Material id="ball" type="unlit" color="#4cc2ff" />
        <World>
          <Entity position={{ x: -0.06, y: 0, z: 0 }} rotation={{ x: 20, y: 30, z: 0 }}>
            <Box width={0.06} height={0.06} depth={0.06} materials={['box']} />
          </Entity>
          <Entity position={{ x: 0.06, y: 0, z: 0 }}>
            <Sphere radius={0.03} materials={['ball']} />
          </Entity>
        </World>
      </Reality>
      <Model id="model" className="model" enable-xr src={`${base}/pyramid.glb`} />
    </div>
  )
}
