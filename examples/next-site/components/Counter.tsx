'use client'

import { useState } from 'react'

export function Counter() {
  const [count, setCount] = useState(0)
  const [taps, setTaps] = useState(0)
  return (
    <section id="client" className="card client" enable-xr onSpatialTap={() => setTaps(value => value + 1)}>
      <h2>Client Component</h2>
      <button id="count" onClick={() => setCount(value => value + 1)}>Pressed {count} times</button>
      <p id="taps">Spatial taps: {taps}</p>
    </section>
  )
}
