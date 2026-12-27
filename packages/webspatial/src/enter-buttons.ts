import type { SpatialCompatMode } from './types'

/** Site styles override this with e.g. `button.spatial-compat-button { … }`. */
const STYLE = `
.spatial-compat-buttons {
  position: fixed; right: 20px; bottom: 20px; z-index: 2147483647;
  display: flex; gap: 10px;
}
.spatial-compat-button {
  box-sizing: border-box; min-width: 64px; height: 40px; margin: 0; padding: 0 14px;
  border: 2px solid #fff; border-radius: 8px;
  background: rgba(0, 0, 0, .55); color: #fff;
  font: 700 16px/1 system-ui, sans-serif; letter-spacing: .04em;
  cursor: pointer; transition: background-color .1s;
}
.spatial-compat-button:hover, .spatial-compat-button:active { background: #ef2d5e; }
.spatial-compat-button:focus-visible { outline: 3px solid #4c9bff; outline-offset: 2px; }
.spatial-compat-button:disabled { opacity: .6; cursor: default; }
`

/** Adds the default look; returns its removal. */
export function installButtonStyle(document: Document): () => void {
  try {
    // Unlike a <style> element this also works under a strict style-src policy.
    const { CSSStyleSheet } = document.defaultView as unknown as typeof globalThis
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(STYLE)
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== sheet)
    }
  } catch {
    return () => {} // The buttons still work with the site's own styles.
  }
}

export const MODE_TEXT: Record<SpatialCompatMode, { text: string; label: string }> = {
  vr: { text: 'VR', label: 'Enter spatial mode' },
  mr: { text: 'MR', label: 'Enter spatial mode in mixed reality' },
}
