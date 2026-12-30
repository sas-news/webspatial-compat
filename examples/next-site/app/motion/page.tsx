'use client'

import { useEffect, useState } from 'react'
import { WebSpatialRuntime } from '@webspatial/react-sdk'
import { useAnimation } from '@webspatial/react-sdk/experimental'

function Moving() {
  const [motion, api, style] = useAnimation({
    from: { transform: { translate: { z: 0 } } }, to: { transform: { translate: { z: 80 } } }, duration: 0.5,
  })
  return (
    <section id="moving" className="card client" enable-xr xr-animation={motion} style={style}>
      <h2>Comes nearer</h2>
      <p id="state">{api.playState}</p>
    </section>
  )
}

export default function Motion() {
  // The server cannot know, so it is asked in the browser.
  const [moves, setMoves] = useState(false)
  useEffect(() => setMoves(WebSpatialRuntime.supports('useAnimation')), [])
  return (
    <main>
      <h1>Animation</h1>
      {moves ? <Moving /> : <p id="flat">Nothing moves on a flat page.</p>}
    </main>
  )
}
