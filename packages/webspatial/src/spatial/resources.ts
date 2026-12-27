const TRANSPARENT =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const MAX_RESOURCE_BYTES = 8 * 1024 * 1024

interface Entry {
  data: string | null
  failed: boolean
}

/**
 * An SVG used as an image may not load anything, so every font and image has to
 * be embedded. Lookups are synchronous; a miss starts a fetch and reports back.
 */
export class ResourceCache {
  private readonly entries = new Map<string, Entry>()
  private readonly sheets = new Map<string, CSSRuleList | null>()
  private disposed = false
  version = 0

  constructor(
    private readonly onChange: () => void,
    private readonly onIssue: (code: string, message: string) => void,
  ) {}

  dispose() {
    this.disposed = true
    this.entries.clear()
    this.sheets.clear()
  }

  /** URL for use inside CSS; transparent until it is available. */
  css(url: string): string {
    return this.get(url) ?? TRANSPARENT
  }

  /** Data URL, or null while loading or after a failure. */
  get(url: string): string | null {
    if (url.startsWith('data:')) return url
    const known = this.entries.get(url)
    if (known) return known.data
    const entry: Entry = { data: null, failed: false }
    this.entries.set(url, entry)
    void this.load(url).then(
      data => {
        entry.data = data
        this.changed()
      },
      error => {
        entry.failed = true
        if (this.disposed) return
        this.onIssue(
          'resource-unreadable',
          `Cannot embed ${url}: ${error instanceof Error ? error.message : String(error)}`,
        )
      },
    )
    return null
  }

  sheet(href: string, win: Window): CSSRuleList | null {
    const known = this.sheets.get(href)
    if (known !== undefined) return known
    this.sheets.set(href, null)
    void fetch(href, { mode: 'cors', credentials: 'omit' })
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
      })
      .then(text => {
        const Sheet = (win as unknown as typeof globalThis).CSSStyleSheet
        const sheet = new Sheet({ baseURL: href })
        sheet.replaceSync(text)
        this.sheets.set(href, sheet.cssRules)
        this.changed()
      })
      .catch(() => {
        // Already reported as unreadable by the caller.
      })
    return null
  }

  private changed() {
    if (this.disposed) return
    this.version += 1
    this.onChange()
  }

  private async load(url: string): Promise<string> {
    const response = await fetch(url, {
      mode: 'cors',
      credentials: 'same-origin',
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const blob = await response.blob()
    if (blob.size > MAX_RESOURCE_BYTES) throw new Error('resource too large')
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error ?? new Error('read failed'))
      reader.readAsDataURL(blob)
    })
  }
}
