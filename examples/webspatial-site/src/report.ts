import type { SpatialCompatDiagnostics } from '@spatial-compat/webspatial'

declare const __BUILD__: string
const KEY = 'demo:last-session-2'
let box: HTMLElement | null = null
let timer = 0

/** Logged by the runtime once the browser has survived the end of a session. */
const SURVIVED = /still running/
let last: SpatialCompatDiagnostics | null = null
let trail: string[] = []

function save(data = last) {
  last = data
  if (!data) return
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...data, events: trail }))
  } catch {
    // The report is then only shown while the page lives.
  }
}

/** Written at once: after a crash, the last entry tells how far it got. */
export function recordEvent(entry: string) {
  // A new session starts counting from zero.
  if (/^0\.0s (virtual surroundings|room shown)/.test(entry)) {
    trail = []
    last = null
  }
  trail.push(entry)
  save()
  const details = box?.querySelector('pre')
  if (details && last) details.textContent = describe(last)
}

const describe = (data: SpatialCompatDiagnostics) =>
  `版: ${__BUILD__}\n${navigator.userAgent}\n${JSON.stringify({ ...data, events: trail }, null, 1)}`

/** Keeps the measurements where a crash of the page cannot take them along. */
export function recordReport(read: () => SpatialCompatDiagnostics | null) {
  hide()
  clearInterval(timer)
  timer = window.setInterval(() => save(read()), 1000)
  save(read())
}

function hide() {
  box?.remove()
  box = null
}

/** Shows the measurements of the last session on the ordinary page. */
export function showReport(data: SpatialCompatDiagnostics | null, note = '') {
  clearInterval(timer)
  hide()
  if (!data) return
  save(data)
  box = document.createElement('details')
  box.id = 'report'
  const summary = document.createElement('summary')
  summary.textContent =
    `${note}計測結果: ${data.framesPerSecond} fps / 描き直し 平均${data.averageCaptureMs} ms 最大${data.worstCaptureMs} ms`
  const details = document.createElement('pre')
  details.textContent = describe(data)
  box.append(summary, details)
  document.body.append(box)
}

/** After a reload: what the previous page had measured. */
export function showSavedReport() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SpatialCompatDiagnostics | null
    if (!saved?.events) return
    trail = saved.events
    showReport(saved, trail.some(entry => SURVIVED.test(entry)) ? '前回の' : '【途中で終了】前回の')
  } catch {
    // Nothing usable was saved.
  }
}
