// Ordinary WebSpatial code for the APIs that the cabinet itself does not use.
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Box, Material, Model, Reality, WebSpatialRuntime, World } from '@webspatial/react-sdk'
import { useAnimation, useEntityAnimation } from '@webspatial/react-sdk/experimental'
import '@fontsource-variable/familjen-grotesk/index.css'
import { start } from './start'
import './style.css'

void start()

interface Api {
  play(): void
  pause(): void
  stop(): void
  reset(): void
  finish(): void
  playState: string
}

const COMMANDS = ['play', 'pause', 'stop', 'reset', 'finish'] as const

function Controls({ api, name }: { api: Api; name: string }) {
  return (
    <div className="row controls">
      {COMMANDS.map(command => (
        <button key={command} id={`${name}-${command}`} onClick={() => api[command]()}>{command}</button>
      ))}
      <output id={`${name}-state`}>{api.playState}</output>
    </div>
  )
}

function MovingCard() {
  const [ended, setEnded] = useState('')
  const [motion, api, style] = useAnimation({
    duration: 2,
    autoStart: false,
    timingFunction: 'easeInOut',
    timeline: {
      '0%': { opacity: 1, transform: { translate: { x: 0, z: 0 }, rotate: { y: 0 } } },
      '50%': { opacity: 0.35, transform: { translate: { x: 60, z: 160 }, rotate: { y: -35 } } },
      '100%': { opacity: 1, transform: { translate: { x: 120, z: 40 }, rotate: { y: 0 } } },
    },
    onStart: () => setEnded(''),
    onComplete: values => setEnded(`arrived at ${values.transform?.translate?.x}`),
  })
  return (
    <section>
      <div id="moving" className="card mover" enable-xr xr-animation={motion} style={style}>
        <h2>useAnimation</h2>
        <p id="ended">{ended || 'Moves, turns and fades'}</p>
      </div>
      <Controls name="card" api={api} />
    </section>
  )
}

function MovingBox() {
  const [animation, api, pose] = useEntityAnimation({
    from: { position: { x: -0.08 }, rotation: { y: 0 } },
    to: { position: { x: 0.08 }, rotation: { y: 180 } },
    duration: 1.5,
    loop: { reverse: true },
  }) as unknown as [never, Api, object]
  return (
    <section>
      <Reality id="reality" className="room">
        <Material id="ink" type="unlit" color="#7a3df0" />
        <World>
          <Box id="box" width={0.06} height={0.06} depth={0.06} materials={['ink']}
            {...pose} {...{ animation }} />
        </World>
      </Reality>
      <Controls name="box" api={api} />
    </section>
  )
}

function Depths() {
  const card = useRef<HTMLDivElement>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    const element = card.current as (HTMLDivElement & { xrOffsetBack?: number; xrClientDepth?: number }) | null
    setText(`back ${element?.xrOffsetBack}, depth ${element?.xrClientDepth}, window ${window.xrInnerDepth}`)
  }, [])
  return (
    <div ref={card} className="card raised" enable-xr>
      <h2>Depth</h2>
      <p id="depths">{text}</p>
      <button id="open" onClick={() => window.open('label.html?specimen=garnet')}>Open a window</button>
      <p>Its size is in the web app manifest. Drag the corner at its lower right to change it.</p>
    </div>
  )
}

function Page() {
  // Asked while rendering, as the SDK recommends: elsewhere there are no animations.
  const moves = WebSpatialRuntime.supports('useAnimation')
  return (
    <main className="motion-page">
      <h1>Motion and windows</h1>
      {!moves && <p id="flat">Enter VR to see what is on this page.</p>}
      <div className="motions">
        {moves && <MovingCard />}
        {moves && <MovingBox />}
        <section>
          <Model id="orbit" className="orbit" enable-xr src="./specimens/amethyst.glb"
            poster="./specimens/amethyst-icon.webp" stagemode="orbit" />
          <p>Drag the crystal to turn it.</p>
        </section>
        <Depths />
      </div>
      <p><a href="./">Back to the cabinet</a></p>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
