// Ordinary WebSpatial code. Only start.ts knows about the compatibility layer.
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { Model, initScene } from '@webspatial/react-sdk'
import type { ModelRef, SpatialDragEvent } from '@webspatial/react-sdk'
import { FRAMES, SPECIMENS, readLabel, specimen } from './specimens'
import type { Specimen } from './specimens'
import { start } from './start'

const REPOSITORY = 'https://github.com/sas-news/webspatial-compat'
const GUIDE = `${REPOSITORY}/blob/main/packages/webspatial/README.md`

const CODE = `// vite.config.ts
import { spatialCompat } from 'webspatial-compat/vite'

export default defineConfig({
  plugins: [
    spatialCompat(),
    react({ jsxImportSource: '@webspatial/react-sdk' }),
  ],
})

// main.tsx
import { SpatialCompat } from 'webspatial-compat'

SpatialCompat.initialize({ fallback: 'webxr', showEnterButton: true })`

const wrap = (degrees: number) => ((degrees % 360) + 360) % 360

/** The specimen: a 3D model in space, a picture of the same model on a flat screen. */
function Stage({ item, turn, onTurn }: { item: Specimen; turn: number; onTurn: (turn: number) => void }) {
  const model = useRef<ModelRef>(null)
  const from = useRef({ x: 0, turn: 0 })
  const pose = () => {
    if (model.current) model.current.entityTransform = new DOMMatrix().rotateAxisAngle(0, 1, 0, turn)
  }
  useEffect(pose, [turn])
  const frame = Math.round(turn / (360 / FRAMES)) % FRAMES

  const down = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    from.current = { x: event.clientX, turn }
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      onTurn(wrap(from.current.turn + (event.clientX - from.current.x) * 0.6))
    }
  }
  return (
    <div className="stage">
      <p className="name" aria-hidden>{item.name}</p>
      <div
        className="still" role="img" aria-label={`${item.name} specimen`}
        style={{
          backgroundImage: `url(./specimens/${item.id}.webp)`,
          backgroundPosition: `${(frame % 6) * 20}% ${Math.floor(frame / 6) * (100 / 3)}%`,
        }}
        onPointerDown={down} onPointerMove={move}
      />
      <Model
        id="specimen" className="specimen" enable-xr ref={model} src={`./specimens/${item.id}.glb`} onLoad={pose}
        onSpatialDragStart={() => { from.current = { x: 0, turn } }}
        onSpatialDrag={(event: SpatialDragEvent) => onTurn(wrap(from.current.turn + event.translationX * 0.6))}
      />
    </div>
  )
}

/** A length against a scale, both as text and as a bar. */
function Measure({ name, value, of, note }: { name: string; value: number; of: number; note: string }) {
  return (
    <div className="measure">
      <span>{name}</span><b>{value}</b>
      <i style={{ '--part': `${(value / of) * 100}%` } as CSSProperties} />
      <small>{note}</small>
    </div>
  )
}

function Code() {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard.writeText(CODE).then(() => setCopied(true), () => {})
  return (
    <div className="code">
      <pre tabIndex={0}><code>{CODE}</code></pre>
      <button className="quiet" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  )
}

export function App() {
  const [item, setItem] = useState<Specimen>(() => specimen(new URLSearchParams(location.search).get('specimen')))
  const [turn, setTurn] = useState(0)
  const [label, setLabel] = useState(() => readLabel(item.id))
  const button = useRef<HTMLDivElement>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    void start(button.current!)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.specimen = item.id
    const update = () => setLabel(readLabel(item.id))
    update()
    // The label is written in another window.
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [item])

  const openLabel = () => {
    initScene('label', previous => ({ ...previous, defaultSize: { width: 640, height: 460 } }))
    window.open(`label.html?specimen=${item.id}`, 'label')
  }

  return (
    <>
      <header>
        <strong><img src="./icon.svg" alt="" width="28" height="28" />WebSpatial Compat</strong>
        <nav>
          <a href={GUIDE}>Guide</a>
          <a href={REPOSITORY}>GitHub</a>
        </nav>
      </header>

      <main>
        <section className="cabinet">
          <div className="intro">
            <h1>WebSpatial pages that step out of the screen</h1>
            <p>
              WebSpatial Compat gives WebSpatial sites depth, windows and 3D objects on headsets
              without the WebSpatial Runtime. This cabinet is such a site.
            </p>
            <div className="enter" ref={button} />
            <p className="hint ready">Point and pinch, or use the controllers.</p>
            <p className="hint flat">
              You are seeing the flat version. Open this page in the browser of a WebXR headset to walk up to it.
            </p>
          </div>

          <div className="exhibit">
            <Stage item={item} turn={turn} onTurn={setTurn} />
            <label className="turn" enable-xr>
              Turn
              <input id="turn" type="range" min="0" max="359" value={Math.round(turn) % 360}
                onChange={event => setTurn(Number(event.target.value))} />
            </label>
          </div>

          <div className="picker" role="group" aria-label="Specimens">
            {SPECIMENS.map(entry => (
              <button key={entry.id} id={`pick-${entry.id}`} aria-pressed={entry === item} onClick={() => setItem(entry)}>
                <span style={{ backgroundImage: `url(./specimens/${entry.id}-icon.webp)` }} />
                {entry.name}
              </button>
            ))}
          </div>
        </section>

        <section className="facts" aria-label={`About ${item.name}`}>
          <article className="card story near" enable-xr>
            <h2>{item.name} <span>{item.formula}</span></h2>
            <p>{item.story}</p>
          </article>
          <article className="card" enable-xr>
            <Measure name="Hardness" value={item.hardness} of={10} note="Diamond is 10" />
            <Measure name="Density" value={item.density} of={10} note="Water is 1" />
            <p className="system">{item.system} crystal system</p>
          </article>
          <article className="card paper tilted" enable-xr>
            <h2>Your label</h2>
            <p id="label" className="written">{label || 'Nothing written yet'}</p>
            <button id="write" onClick={openLabel}>Write a label</button>
          </article>
        </section>

        <section className="about">
          <div>
            <h2>What it adds</h2>
            <dl>
              <dt>On a headset with WebXR</dt>
              <dd>
                One button. Elements marked <code>enable-xr</code> become planes of their own, models
                become objects, and links or <code>window.open</code> become more windows. Hands,
                controllers and a built-in keyboard reach the real page.
              </dd>
              <dt>With the WebSpatial Runtime</dt>
              <dd>Nothing. The official SDK does its work.</dd>
              <dt>Everywhere else</dt>
              <dd>Nothing. There is no button, and the 3D code is never downloaded.</dd>
            </dl>
          </div>
          <div>
            <h2>Add it to a site</h2>
            <Code />
            <p>
              There are plugins for Next.js (<a href="./next/">see a sample</a>) and webpack too;{' '}
              <a href={GUIDE}>the guide</a> explains how to set them up.{' '}
              Animations, depth and windows of other sizes are on <a href="./motion.html">a page of their own</a>.
            </p>
          </div>
        </section>

        <section className="state">
          <h2>An experiment for every WebXR headset</h2>
          <p>
            It is meant for any headset whose browser has WebXR. So far it has run on one, a Meta Quest 2:
            windows, 3D, hand tracking and typing worked there. A real WebSpatial Runtime is untested too. Pages from other origins cannot be shown, and text cannot be
            selected. <a href={`${REPOSITORY}/blob/main/docs/limitations.md`}>All limitations</a>
          </p>
        </section>
      </main>

      <footer>
        <span>MIT licence. An independent project, not affiliated with WebSpatial or Meta.</span>
        <a href={`${REPOSITORY}/tree/main/examples/demo`}>Source of this page</a>
      </footer>
    </>
  )
}
