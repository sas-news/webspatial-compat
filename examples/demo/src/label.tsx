import { useState } from 'react'
import type { MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/familjen-grotesk/index.css'
import { readLabel, specimen, writeLabel } from './specimens'
import { start } from './start'
import './style.css'

const item = specimen(new URLSearchParams(location.search).get('specimen'))
document.documentElement.dataset.specimen = item.id
void start()

/**
 * A window of the cabinet closes. A page that was entered by itself leads to the
 * cabinet instead, without leaving space.
 */
function done(event: MouseEvent) {
  if (!window.opener || window.compat?.getState().status === 'active') return
  event.preventDefault()
  window.close()
}

function LabelPage() {
  const [text, setText] = useState(() => readLabel(item.id))
  const change = (value: string) => {
    setText(value)
    writeLabel(item.id, value)
  }
  return (
    <main className="label-page">
      <h1>Label for {item.name.toLowerCase()}</h1>
      <div className="card paper near" enable-xr>
        <label htmlFor="text">Where did you find it?</label>
        <input id="text" value={text} maxLength={60} autoComplete="off" placeholder="Beach, after the storm"
          onChange={event => change(event.target.value)} />
        <p>The cabinet shows it while you type. It stays in this browser.</p>
      </div>
      <div className="row">
        <a id="done" className="button" href={`./?specimen=${item.id}`} onClick={done}>Done</a>
        <button className="quiet" onClick={() => change('')}>Clear</button>
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<LabelPage />)
