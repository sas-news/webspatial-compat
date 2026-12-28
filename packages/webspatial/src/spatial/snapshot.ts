import {
  STATE,
  absoluteUrl,
  fixViewportUnits,
  flattenSheets,
  mapUrls,
  sheetSignature,
} from './css'
import type { FlattenContext } from './css'
import { CARET_FONT, CARET_LETTER } from './caret-font'
import { fieldCaret, fieldScroll, paintsCaret } from './field-writer'
import {
  assignSheets,
  createElementLayer,
  createRootLayer,
  isSpatialElement,
  pageScroll,
  parsePx,
  viewportSize,
} from './layers'
import type { Layer, Rect } from './layers'
import { getRegistry } from './registry'
import type { ResourceCache } from './resources'

const XHTML = 'http://www.w3.org/1999/xhtml'
const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'source', 'track', 'wbr',
])
const DROPPED = new Set([
  'script', 'style', 'link', 'meta', 'base', 'title', 'noscript', 'template',
  'source', 'track',
])
const BLOCK_DISPLAY = new Set(['block', 'flex', 'grid', 'flow-root', 'list-item'])
const ATTRIBUTE_NAME = /^[A-Za-z_][\w.-]*$/
/** Purely spatial; painted pixels must not depend on them. */
const SPATIAL_PROPERTIES = new Set([
  'transform', 'transform-origin', 'translate', 'rotate', 'scale',
  '--xr-back', '--xr-depth', '--xr-background-material', '--xr-z-index',
])
/** Inline changes to these move a plane without repainting it. */
const MOVING_PROPERTIES = new Set([
  'transform', 'transform-origin', 'translate', 'rotate', 'scale',
])
/** Set on elements that belong to this library and never to the page. */
export const OWN_UI = 'data-spatial-compat-root'

export interface PointerStates {
  hover: ReadonlySet<Element>
  active: ReadonlySet<Element>
}

export interface Snapshot {
  layers: Layer[]
  sheets: Layer[][]
  /** SVG markup that paints the given planes, which must not overlap. */
  source(members: readonly Layer[]): { markup: string; region: Rect }
  /** Changes whenever the pixels of a plane may; cheaper than its markup. */
  layerKey(layer: Layer): string
  /** Applies new pointer states without reading the document again. */
  setStates(states: PointerStates): void
  /** Null when the page plane needs new pixels for every bit of scrolling. */
  band: Band | null
  /** Something keeps changing without DOM mutations (animation, video, canvas). */
  live: boolean
}

/** Rows of the document that are painted, at a horizontal scroll position. */
export interface Band {
  x: number
  top: number
  bottom: number
  /** Height of the document and of its window. */
  end: number
  page: number
}

/** Whether the rows still reach far enough around the window. */
export function bandLasts({ top, bottom, end, page }: Band, scrollY: number): boolean {
  const spare = page * 0.15
  return (top === 0 || scrollY - top >= spare) &&
    (bottom >= end - 1 || bottom - scrollY - page >= spare)
}

export interface SnapshotOptions {
  cssDiscovery: boolean
  pixelRatio: number
}

export function escapeXml(value: string): string {
  return value
    // Characters XML 1.0 cannot represent would invalidate the whole image.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Inline style that affects pixels, leaving out what only moves a plane. */
export function paintedInlineStyle(element: Element): string {
  const { style } = element as HTMLElement
  let text = ''
  for (const property of Array.from(style ?? [])) {
    if (MOVING_PROPERTIES.has(property)) continue
    text += `${property}:${style.getPropertyValue(property)};`
  }
  return text
}

/**
 * Selectors for the elements whose hover or press state some rule looks at.
 * null means that this cannot be told, so every element counts.
 */
export function stateSubjects(css: string): string[] | null {
  const subjects = new Set<string>()
  const attribute = new RegExp(`\\[(?:${STATE.hover}|${STATE.active})\\]`, 'g')
  let from = 0
  // One pass: embedded fonts make style sheets of a megabyte, on which a pattern
  // that looks for the start of each selector takes many seconds.
  for (const { 0: mark, index: at } of css.matchAll(/[{};]/g)) {
    const prelude = css.slice(from, at)
    from = at + 1
    if (mark !== '{' || !(prelude.includes(`[${STATE.hover}]`) || prelude.includes(`[${STATE.active}]`))) continue
    if (prelude.includes('&') || prelude.trim().startsWith('@')) return null
    for (const { index } of prelude.matchAll(attribute)) {
      // From the start of this selector to the end of the compound.
      let depth = 0
      let start = 0
      for (let i = 0; i < index; i += 1) {
        if (prelude[i] === '(') depth += 1
        else if (prelude[i] === ')') depth -= 1
        else if (prelude[i] === ',' && depth === 0) start = i + 1
      }
      if (depth !== 0) return null
      let end = index
      for (; end < prelude.length; end += 1) {
        const c = prelude[end]!
        if (c === '(' || c === '[') depth += 1
        else if (c === ')' || c === ']') depth -= 1
        else if (depth === 0 && /[\s>+~,]/.test(c)) break
      }
      const compound = prelude.slice(start, end)
        .replace(attribute, '')
        .replace(/::[\w-]+(\([^)]*\))?/g, '')
        .replaceAll(`[${STATE.root}]`, ':root')
        .replaceAll(`[${STATE.focus}]`, '')
        .replaceAll(`[${STATE.focusWithin}]`, '')
        .trimStart()
      // `.menu :hover` looks at every element in the menu.
      subjects.add(/(^|[\s>+~])$/.test(compound) ? `${compound}*` : compound)
    }
  }
  return [...subjects]
}

/** The browser's own ring around a field being typed into; any style of the site wins. */
const FOCUS_RING =
  `:where([${STATE.focus}]:is(textarea,[contenteditable],input:not([type=range],[type=checkbox],` +
  '[type=radio],[type=button],[type=submit],[type=reset],[type=color],[type=file],[type=image])))' +
  '{outline:2px solid #2f81f7;outline-offset:1px}'

/**
 * Gecko draws no native form controls inside an image: a slider is only its
 * thumb, a checkbox nothing at all. Other engines drop these rules. They have no
 * specificity, so any style of the site wins.
 */
const GECKO_CONTROLS =
  ':where(input[type=range])::-moz-range-track{height:4px;border-radius:2px;background:#c4c4cc}' +
  ':where(input[type=range])::-moz-range-progress{height:4px;border-radius:2px;background:var(--sc-accent,#0060df)}' +
  ':where(input[type=range])::-moz-range-thumb{box-sizing:border-box;width:16px;height:16px;border:2px solid #fff;border-radius:50%;background:#5b5b66}' +
  '@supports (-moz-orient:inline){' +
  ':where([data-sc-native]){appearance:none;box-sizing:border-box;width:13px;height:13px;border:1px solid #8f8f9d;background:#fff}' +
  ':where([data-sc-native=checkbox]){border-radius:2px}' +
  ':where([data-sc-native=radio]){border-radius:50%}' +
  ':where([data-sc-native]:checked){border-color:var(--sc-accent,#0060df);background:var(--sc-accent,#0060df) center/100% no-repeat}' +
  ":where([data-sc-native=checkbox]:checked){background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 6.5 5 9l4.5-6' fill='none' stroke='white' stroke-width='1.8'/%3E%3C/svg%3E\")}" +
  ':where([data-sc-native=radio]:checked){background-image:radial-gradient(#fff 32%,transparent 36%)}}'

/** Turns a live document into images of its planes, without touching the page. */
export class DocumentSnapshotter {
  private css = ''
  private cssKey = ''
  private subjects: string[] | null = []
  private subjectsOf = ''
  private readonly pictures = new WeakMap<Element, { key: string; data: string }>()

  constructor(
    private readonly win: Window,
    private readonly resources: ResourceCache,
    private readonly options: SnapshotOptions,
    private readonly onIssue: (code: string, message: string) => void,
  ) {}

  /** Keeps only the elements whose pointer state can change pixels. */
  relevant(states: PointerStates): PointerStates {
    const { subjects } = this
    if (!subjects) return states
    const filter = (elements: ReadonlySet<Element>) => {
      const kept = new Set<Element>()
      for (const element of elements) {
        try {
          if (subjects.some(selector => element.matches(selector))) kept.add(element)
        } catch {
          kept.add(element)
        }
      }
      return kept
    }
    return { hover: filter(states.hover), active: filter(states.active) }
  }

  private stylesheet(domVersion: number): string {
    const { win, resources } = this
    const doc = win.document
    let fonts = 0
    doc.fonts?.forEach(face => {
      if (face.status === 'loaded') fonts += 1
    })
    const key = [
      sheetSignature(doc), resources.version, win.innerWidth, win.innerHeight,
      fonts, doc.head?.childElementCount, domVersion,
    ].join('|')
    if (key !== this.cssKey) {
      this.cssKey = key
      this.css = flattenSheets(doc, this.context())
    }
    return this.css
  }

  private context(): FlattenContext {
    return {
      win: this.win,
      doc: this.win.document,
      resources: this.resources,
      onIssue: this.onIssue,
    }
  }

  /**
   * The part of the page to paint, in px of the document. The last one is kept as
   * long as it will do: then scrolling alone needs no new pixels.
   */
  private band(page: Layer): Band {
    const { win } = this
    const { h } = page.rect
    const scroll = pageScroll(win)
    const end = Math.max(h + scroll.y, scroll.maxY + h)
    const last = this.lastBand
    if (last && last.x === scroll.x && last.end === end && last.page === h && bandLasts(last, scroll.y)) return last
    const top = Math.max(0, Math.floor(scroll.y - (scroll.maxY ? h / 2 : 0)))
    const bottom = Math.min(end, Math.ceil(scroll.y + h + (scroll.maxY ? h / 2 : 0)))
    return (this.lastBand = { x: scroll.x, top, bottom, end, page: h })
  }
  private lastBand: Band | null = null

  capture(states: PointerStates, headVersion: number): Snapshot {
    const { win, resources, options } = this
    const doc = win.document
    const registry = getRegistry(win)
    const page = createRootLayer(win)
    const layers: Layer[] = [page]
    const viewport = page.rect
    const size = viewportSize(win)
    const band = this.band(page)
    const { scrollX, scrollY } = win
    page.paint = { x: 0, y: band.top - scrollY, w: viewport.w, h: band.bottom - band.top }
    /** Something in the page plane does not scroll along with the rest of it. */
    let pinned = false
    /** Ancestors that would cut off planes sticking out of them. */
    const opened = new Map<Element, string>()
    const shadowCss: string[] = []
    const out: string[] = []
    // For layerKey(): text and local attributes only repaint the planes they are in.
    const tags: string[] = []
    const texts: string[][] = [[]]
    /** Where each element's state attributes go in `out`. */
    const slots = new Map<Element, { index: number; owner: Layer }>()
    /** Local attributes by element. */
    const owns = new Map<Element, string>()
    let current = states
    let live = false

    // Values currently held by CSS/Web animations; the image starts at time 0.
    const animated = new Map<Element, Set<string>>()
    for (const animation of doc.getAnimations?.() ?? []) {
      const effect = animation.effect as KeyframeEffect | null
      if (!effect?.target || effect.pseudoElement) continue
      if (animation.playState === 'running') live = true
      let properties = animated.get(effect.target)
      if (!properties) animated.set(effect.target, (properties = new Set()))
      for (const frame of effect.getKeyframes()) {
        for (const name of Object.keys(frame)) {
          if (!/^(offset|easing|composite|computedOffset)$/.test(name)) {
            properties.add(
              name.startsWith('--')
                ? name
                : name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`),
            )
          }
        }
      }
    }

    const focusChain = new Set<Element>()
    const focused = doc.activeElement
    for (let e = focused; e && e !== doc.body; e = e.parentElement) {
      focusChain.add(e)
    }

    const picture = (element: Element, w: number, h: number, key: string) => {
      const cached = this.pictures.get(element)
      if (cached?.key === key) return cached.data
      const scale = options.pixelRatio
      const canvas = doc.createElement('canvas')
      canvas.width = Math.max(1, Math.min(2048, Math.round(w * scale)))
      canvas.height = Math.max(1, Math.min(2048, Math.round(h * scale)))
      try {
        const context = canvas.getContext('2d')!
        context.drawImage(element as CanvasImageSource, 0, 0, canvas.width, canvas.height)
        const data = canvas.toDataURL('image/webp', 0.92)
        this.pictures.set(element, { key, data })
        return data
      } catch {
        return null // Tainted by a cross-origin source.
      }
    }

    const imageSource = (img: HTMLImageElement, w: number, h: number) => {
      const url = img.currentSrc || img.src
      if (!url || !img.complete || img.naturalWidth === 0) return null
      if (url.startsWith('data:') && url.length < 20_000) return url
      // Scaling to the displayed size keeps large photos out of the markup, but
      // object-fit needs the intrinsic ratio.
      const ratio = img.naturalWidth / img.naturalHeight
      const cover = Math.max(w, h * ratio)
      const width = Math.min(cover, img.naturalWidth)
      const data = picture(
        img, width, width / ratio, `${url}|${Math.round(width)}`,
      )
      return data ?? resources.get(url)
    }

    let scrolled = ''
    const stateOf = (element: Element) =>
      (current.hover.has(element) ? ` ${STATE.hover}=""` : '') +
      (current.active.has(element) ? ` ${STATE.active}=""` : '')

    const visit = (
      element: Element,
      owner: Layer,
      parentStyle: CSSStyleDeclaration | null,
      parentNamespace: string,
      shift: { x: number; y: number } | null,
    ) => {
      const name = element.localName
      if (DROPPED.has(name) && element.namespaceURI === XHTML) return
      if (element.hasAttribute(OWN_UI)) return
      const style = win.getComputedStyle(element)
      const hidden = style.display === 'none'
      const isHtml = element.namespaceURI === XHTML
      const html = element as HTMLElement

      const meta = registry.elements.get(element)
      let layer = owner
      let isLayer = false
      if (
        !hidden && isHtml && element !== doc.documentElement &&
        // Attachments are flat: spatial elements in them are ordinary HTML.
        owner.meta?.kind !== 'attachment' &&
        isSpatialElement(element, style, parentStyle, meta, options.cssDiscovery)
      ) {
        layer = createElementLayer(win, layers.length, element, style, owner, page)
        layers.push(layer)
        const { x, y, w, h } = layer.rect
        if (x < 0 || y < 0 || x + w > viewport.w || y + h > viewport.h) {
          // Planes are painted where they are before any transform, which may be
          // beyond an ancestor that their final place is well within.
          let within: Layer | null = owner
          for (let e = element.parentElement; e && e !== doc.body && e !== doc.documentElement; e = e.parentElement) {
            while (within?.element && !within.element.contains(e)) within = within.parent
            const around = win.getComputedStyle(e)
            if (!/hidden|clip/.test(around.overflow) || e.scrollTop || e.scrollLeft) continue
            const edge = e.getBoundingClientRect()
            const from = within?.element?.getBoundingClientRect()
            const left = edge.left + (from ? within!.rect.x - from.left : 0)
            const top = edge.top + (from ? within!.rect.y - from.top : 0)
            // One that ends at the edge of the window, not a frame within the page.
            if (!(
              (y + h > top + edge.height && edge.bottom >= viewport.h - 1) || (y < top && edge.top <= 1) ||
              (x + w > left + edge.width && edge.right >= viewport.w - 1) || (x < left && edge.left <= 1)
            )) continue
            // What `overflow: hidden` does to the layout has to stay.
            opened.set(e, [
              around.display === 'block' && 'flow',
              around.minWidth === 'auto' && 'w', around.minHeight === 'auto' && 'h',
            ].filter(Boolean).join(' '))
            layer.open = true
          }
        }
        texts.push([])
        isLayer = true
      }

      if (layer === page && !hidden && /fixed|sticky/.test(style.position)) pinned = true

      const attributes: string[] = []
      /** Attributes that can only affect the pixels of this plane and planes in it. */
      const local: string[] = []
      const inline: string[] = []
      /** The browser sets the cursor like any letter, so it is always at the right one. */
      const withCaret = (value: string) => {
        const caret = fieldCaret.get(element)
        if (caret === undefined || !value || !paintsCaret(element)) return value
        inline.push(`font-family:${style.fontFamily},sc-caret!important`)
        return value.slice(0, caret) + CARET_LETTER + value.slice(caret)
      }
      for (const attribute of Array.from(element.attributes)) {
        const { name: key, value } = attribute
        if (key === 'style' || key.startsWith('on') || key.startsWith('data-sc-')) continue
        if (isHtml && (key === 'src' || key === 'srcset' || key === 'sizes' ||
          key === 'autofocus' || key === 'loading' || key === 'value' ||
          key === 'checked' || key === 'selected' || key === 'poster')) continue
        if (attribute.namespaceURI === 'http://www.w3.org/1999/xlink') {
          attributes.push(` xlink:${attribute.localName}="${escapeXml(value)}"`)
        } else if (ATTRIBUTE_NAME.test(key) && key !== 'xmlns') {
          attributes.push(` ${key}="${escapeXml(value)}"`)
        }
      }

      const inlineStyle = html.style as CSSStyleDeclaration | undefined
      if (inlineStyle?.length) {
        const moving = animated.get(element)
        for (const property of Array.from(inlineStyle)) {
          // Not shown: its pictures would only make every image of the page larger.
          if (hidden && property !== 'display') continue
          if (isLayer && SPATIAL_PROPERTIES.has(property)) continue
          if (moving?.has(property)) continue
          const value = inlineStyle.getPropertyValue(property)
          const priority = inlineStyle.getPropertyPriority(property)
          inline.push(
            `${property}:${mapUrls(fixViewportUnits(value, size), url => resources.css(absoluteUrl(url, doc.baseURI)))}${priority ? '!important' : ''}`,
          )
        }
      }
      for (const property of animated.get(element) ?? []) {
        if (isLayer && SPATIAL_PROPERTIES.has(property)) continue
        const value = style.getPropertyValue(property)
        if (value) inline.push(`${property}:${value}`)
      }

      if (isLayer) {
        // Position comes from the plane, so its pixels are painted untransformed.
        // An identity transform keeps the containing block a transform creates.
        const transformed = style.transform !== 'none'
        inline.push(
          `transform:${transformed ? 'translate(0)' : 'none'}!important`,
          'translate:none!important', 'rotate:none!important', 'scale:none!important',
        )
      }
      // The page itself never shows them.
      if (isLayer && meta?.kind === 'attachment') inline.push('opacity:1!important')
      if (shift) inline.push(`translate:${-shift.x}px ${-shift.y}px`)

      if (element === focused && focused !== doc.body) {
        attributes.push(` ${STATE.focus}=""`)
      }
      if (focusChain.has(element)) attributes.push(` ${STATE.focusWithin}=""`)
      attributes.push(` ${STATE.owner}="${layer.id}"`)

      const box = hidden ? null : element.getBoundingClientRect()

      if (element === doc.documentElement) {
        attributes.push(` ${STATE.root}=""`)
        // The viewport, not <html>/<body>, scrolls and clips.
        inline.push('overflow:visible!important')
        if (scrollX || scrollY) {
          scrolled = `position:relative;top:${-scrollY}px;left:${-scrollX}px`
        }
      } else if (element === doc.body && parentStyle?.overflow === 'visible') {
        inline.push('overflow:visible!important')
      }

      if (box && isHtml) {
        if (style.position === 'sticky') {
          // Without a scroll container the element would fall back to its static
          // position; express the current offset relative to that position.
          const previous = element.previousElementSibling?.getBoundingClientRect()
          const parentBox = element.parentElement?.getBoundingClientRect()
          const natural = previous
            ? previous.bottom
            : parentBox
              ? parentBox.top + parsePx(parentStyle?.paddingTop ?? '') +
                parsePx(parentStyle?.borderTopWidth ?? '')
              : box.top
          const delta = box.top - natural - parsePx(style.marginTop)
          inline.push(
            'position:relative',
            `top:${Math.abs(delta) > 1 ? delta : 0}px`, 'left:auto', 'bottom:auto',
          )
        }
        let topLayer = false
        try {
          topLayer = element.matches(':modal') || element.matches(':popover-open')
        } catch {
          // Older engines without these selectors have no top layer either.
        }
        if (topLayer) {
          inline.push(
            `display:${style.display}!important`, 'position:fixed', 'inset:auto',
            `left:${box.x}px`, `top:${box.y}px`, `width:${box.width}px`,
            `height:${box.height}px`, 'box-sizing:border-box', 'margin:0',
            'z-index:2147483647',
          )
        }
      }

      // Replaced content must be embedded and keeps its laid-out size.
      let text: string | null = null
      if (box && isHtml) {
        const lockSize = () =>
          inline.push(`width:${style.width}!important`, `height:${style.height}!important`)
        if (name === 'img') {
          lockSize()
          const source = imageSource(element as HTMLImageElement, box.width, box.height)
          if (source) local.push(` src="${escapeXml(source)}"`)
          else inline.push('visibility:hidden')
        } else if (name === 'canvas' || name === 'video') {
          live = true
          lockSize()
          const media = element as HTMLVideoElement & HTMLCanvasElement
          const w = name === 'video' ? media.videoWidth : media.width
          const h = name === 'video' ? media.videoHeight : media.height
          const data = w && h
            ? picture(element, Math.min(w, box.width), Math.min(h, box.height), `live|${Math.floor(performance.now())}`)
            : null
          if (data) {
            const fit = style.objectFit === 'cover' ? 'cover'
              : style.objectFit === 'fill' ? '100% 100%' : 'contain'
            inline.push(
              `background:url("${data}") center / ${fit} no-repeat content-box`,
            )
          }
        } else if (name === 'iframe' || name === 'embed' || name === 'object') {
          lockSize()
          this.onIssue('embedded-frame-not-rendered', `<${name}> content is not rendered in the spatial scene`)
          inline.push('background:rgba(127,127,127,.25)')
        } else if (name === 'input') {
          const input = element as HTMLInputElement
          if (input.type !== 'file') local.push(` value="${escapeXml(withCaret(input.value))}"`)
          if (input.checked) local.push(' checked=""')
          const moved = fieldScroll.get(element)
          if (moved) inline.push(`text-indent:${(Number.parseFloat(style.textIndent) || 0) - moved}px!important`)
          if (/^(checkbox|radio)$/.test(input.type) && style.appearance !== 'none') {
            attributes.push(` data-sc-native="${input.type}"`)
          }
          if (style.accentColor && style.accentColor !== 'auto') {
            inline.push(`--sc-accent:${style.accentColor}`)
          }
        } else if (name === 'option') {
          const option = element as HTMLOptionElement
          if (option.hasAttribute('value')) local.push(` value="${escapeXml(option.value)}"`)
          if (option.selected) local.push(' selected=""')
        } else if (name === 'textarea') {
          text = withCaret((element as HTMLTextAreaElement).value)
        } else if (name === 'progress' || name === 'meter' || name === 'li' || name === 'button') {
          const value = element.getAttribute('value')
          if (value !== null) attributes.push(` value="${escapeXml(value)}"`)
        }
      } else if (box && name === 'image') {
        const href = (element as SVGImageElement).href?.baseVal
        const data = href ? resources.get(absoluteUrl(href, doc.baseURI)) : null
        if (data) attributes.push(` href="${escapeXml(data)}"`)
      }

      // Far outside the window only the box matters. Skipping the content keeps
      // long pages affordable.
      // What <model> contains is its sources, and a picture for browsers without it.
      let pruned = hidden || (isLayer && meta?.kind === 'model')
      if (
        box && isHtml && element.childElementCount > 0 &&
        BLOCK_DISPLAY.has(style.display) && element !== doc.body &&
        element !== doc.documentElement && box.width > 0 && box.height > 0 &&
        (box.bottom < Math.min(page.paint.y, -viewport.h / 2) ||
          box.top > Math.max(page.paint.y + page.paint.h, viewport.h * 1.5)) &&
        style.position !== 'sticky'
      ) {
        pruned = true
        inline.push(
          `height:${html.offsetHeight}px!important`, `width:${html.offsetWidth}px!important`,
          'box-sizing:border-box!important', 'flex:none!important',
        )
      }

      if (inline.length) local.push(` style="${escapeXml(inline.join(';'))}"`)
      if (element.shadowRoot) {
        const scopeId = shadowCss.length
        attributes.push(` ${STATE.shadow}="${scopeId}"`)
        shadowCss.push(
          `@scope ([${STATE.shadow}="${scopeId}"]) {\n${flattenSheets(element.shadowRoot, this.context())
            .replace(/:host\(([^)]*)\)/g, ':scope:is($1)')
            .replace(/:host\b/g, ':scope')}\n}`,
        )
      }
      const namespace = element.namespaceURI ?? XHTML
      if (namespace !== parentNamespace) {
        attributes.push(` xmlns="${escapeXml(namespace)}"`)
      }
      const tag = `<${name}${attributes.join('')}`
      const own = local.join('')
      tags.push(tag)
      if (own) {
        texts[layer.id]!.push(`<${tags.length}${own}`)
        owns.set(element, own)
      }
      // Scrolling moves planes; it does not change what is on them.
      const root = scrolled && element === doc.documentElement
      slots.set(element, { index: out.length + 1, owner: layer })
      out.push(tag, stateOf(element), root
        ? own.includes(' style="')
          ? own.replace(' style="', ` style="${scrolled};`)
          : `${own} style="${scrolled}"`
        : own)
      if (VOID.has(name) && isHtml) {
        out.push('/>')
        return
      }
      out.push('>')

      if (text !== null) {
        const content = escapeXml(text)
        out.push(content)
        texts[layer.id]!.push(content)
      } else if (!pruned) {
        const scrolls =
          isHtml && element !== doc.documentElement &&
          (element !== doc.body || parentStyle?.overflow !== 'visible') &&
          (element.scrollTop !== 0 || element.scrollLeft !== 0)
        const offset = scrolls
          ? { x: element.scrollLeft, y: element.scrollTop }
          : null
        visitChildren(
          element.shadowRoot ?? element, layer, style, namespace, offset,
        )
      }
      out.push(`</${name}>`)
    }

    const visitChildren = (
      parent: Element | ShadowRoot,
      owner: Layer,
      style: CSSStyleDeclaration,
      namespace: string,
      shift: { x: number; y: number } | null,
    ) => {
      let nodes: Iterable<Node> = Array.from(parent.childNodes)
      if ((parent as Element).localName === 'slot') {
        const assigned = (parent as HTMLSlotElement).assignedNodes?.({ flatten: true })
        if (assigned?.length) nodes = assigned
      }
      for (const node of nodes) {
        if (node.nodeType === 1) {
          visit(node as Element, owner, style, namespace, shift)
        } else if (node.nodeType === 3 && node.nodeValue) {
          const content = escapeXml(node.nodeValue)
          texts[owner.id]!.push(content, '|')
          out.push(
            shift && node.nodeValue.trim()
              ? `<span style="position:relative;left:${-shift.x}px;top:${-shift.y}px">${content}</span>`
              : content,
          )
        }
      }
    }

    const css = this.stylesheet(headVersion)
    const rootStyle = win.getComputedStyle(doc.documentElement)
    visit(doc.documentElement, page, null, '', null)
    for (const [element, how] of opened) {
      const slot = slots.get(element)
      if (slot) out[slot.index + 1] += ` ${STATE.open}="${how}"`
    }
    const sheets = assignSheets(layers.filter(layer => layer.visible))

    // <html>/<body> backgrounds cover the whole canvas, not just their boxes.
    const bodyStyle = doc.body ? win.getComputedStyle(doc.body) : null
    const paints = (style: CSSStyleDeclaration | null) =>
      style !== null &&
      (style.backgroundImage !== 'none' || !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor))
    const canvasStyle = paints(rootStyle) ? rootStyle : paints(bodyStyle) ? bodyStyle : null
    if (canvasStyle?.backgroundAttachment.includes('fixed')) pinned = true
    if (pinned) page.paint = { ...viewport }
    texts[0]!.push(pinned ? scrolled : `${band.x} ${band.top} ${band.bottom}`)
    const canvas = canvasStyle
      ? mapUrls(canvasStyle.background, url => resources.css(absoluteUrl(url, doc.baseURI)))
      : 'none'

    const rootBox = doc.documentElement.getBoundingClientRect()
    const head = ({ w, h }: Rect) =>
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
      `width="${w}" height="${h}" ` +
      `style="font-size:${rootStyle.fontSize};color-scheme:${escapeXml(rootStyle.colorScheme)}"><style>`
    const reset =
      '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' +
      '::-webkit-scrollbar{display:none}'
    const common = escapeXml([CARET_FONT, FOCUS_RING, GECKO_CONTROLS, css, ...shadowCss, reset].join('\n'))
    const clipFor = (layer: Layer) =>
      `[${STATE.owner}="${layer.id}"]:where(:not([${STATE.owner}="${layer.id}"] *))` +
      // Hidden ancestors would otherwise pass their visibility on.
      `{visibility:visible!important;clip-path:inset(0 round ${layer.radii.map(r => `${r}px`).join(' ')})!important}`

    if (this.subjectsOf !== common) {
      this.subjectsOf = common
      this.subjects = stateSubjects([css, ...shadowCss].join('\n'))
    }
    // Rules such as `a:hover + .panel` reach outside the hovered element, and
    // `:checked ~ .panel` outside the control.
    const stateReachesOut = new RegExp(`\\[(${STATE.hover}|${STATE.active})\\][^{},]*[~+]|:has\\(`).test(css)
    const localReachesOut = /(:checked|:placeholder-shown|\[(style|value|checked|src))[^{},]*[~+]|:has\(/.test(css)
    const structure = [
      common, canvas, tags.join(''), ...(localReachesOut ? texts.map(part => part.join('')) : []),
    ].join('\n')

    return {
      layers,
      sheets,
      band: pinned ? null : band,
      live,
      setStates(next) {
        for (const element of new Set([
          ...current.hover, ...current.active, ...next.hover, ...next.active,
        ])) {
          const slot = slots.get(element)
          if (!slot) continue
          out[slot.index] =
            (next.hover.has(element) ? ` ${STATE.hover}=""` : '') +
            (next.active.has(element) ? ` ${STATE.active}=""` : '')
        }
        current = next
      },
      layerKey(layer) {
        const { rect, paint, origin, radii, open } = layer
        const parts = [
          structure,
          `${layer.id}:${(layer.element
            ? [rect.w, rect.h, paint.x - origin.x, paint.y - origin.y, paint.w, paint.h] : [rect.w, rect.h])
            .map(value => value.toFixed(2))} ${radii} ${open ?? ''}`,
        ]
        parts.push(texts[layer.id]!.join(''))
        // Values are inherited from everything around the plane.
        for (let e = layer.element?.parentElement; e; e = e.parentElement) {
          parts.push(owns.get(e) ?? '')
        }
        for (const element of new Set([...current.hover, ...current.active])) {
          const slot = slots.get(element)
          if (!slot) continue
          if (
            stateReachesOut || slot.owner === layer ||
            (layer.element && element.contains(layer.element))
          ) parts.push(`${slot.index}${out[slot.index]}`)
        }
        return parts.join('\n')
      },
      source(members) {
        const boxes = members.map(pixelBounds)
        const x = Math.min(...boxes.map(box => box.x))
        const y = Math.min(...boxes.map(box => box.y))
        const region = {
          x, y,
          w: Math.max(...boxes.map(box => box.x + box.w)) - x,
          h: Math.max(...boxes.map(box => box.y + box.h)) - y,
        }
        const withPage = members.includes(page)
        const shown = members
          .map(layer => `[${STATE.owner}="${layer.id}"]`)
          .join(',')
        const only =
          `[${STATE.owner}]:not(:is(${shown || 'none'})){visibility:hidden!important}` +
          members.filter(layer => layer.element).map(clipFor).join('') +
          (withPage ? '' :
            `[${STATE.open}]{overflow:visible!important}[${STATE.open}~=flow]{display:flow-root!important}` +
            `[${STATE.open}~=w]{min-width:0!important}[${STATE.open}~=h]{min-height:0!important}`)
        // The background belongs to the document and scrolls with it.
        const ground = pinned ? 'inset:0'
          : `left:${-scrollX}px;top:${-scrollY}px;width:${Math.max(viewport.w, rootBox.width)}px;` +
            `height:${Math.max(viewport.h, rootBox.height)}px`
        const markup = (
          `${head(region)}${common}${escapeXml(only)}</style>` +
          `<foreignObject x="${-region.x}" y="${-region.y}" style="overflow:visible" width="${viewport.w}" height="${viewport.h}">` +
          (withPage
            ? `<div xmlns="${XHTML}" style="position:absolute;${ground};z-index:-1;background:${escapeXml(canvas)}"></div>`
            : '') +
          `${out.join('')}</foreignObject></svg>`
        )
        return { markup, region }
      },
    }
  }
}

/** The whole CSS pixels painted for a plane. */
export function pixelBounds({ paint }: Layer): Rect {
  const x = Math.floor(paint.x)
  const y = Math.floor(paint.y)
  return { x, y, w: Math.ceil(paint.x + paint.w) - x, h: Math.ceil(paint.y + paint.h) - y }
}

export async function loadImage(
  win: Window,
  source: string,
  size: Rect,
): Promise<HTMLImageElement> {
  const image = new (win as unknown as typeof globalThis).Image()
  image.width = size.w
  image.height = size.h
  // A data URL (unlike a blob URL) leaves the canvas readable by WebGL.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`
  await image.decode()
  return image
}

/** Draws one part of a page image; true when the canvas kept its size. */
export function paint(
  image: HTMLImageElement,
  bounds: Rect,
  /** The part of the page that the image shows. */
  region: Rect,
  canvas: HTMLCanvasElement,
  pixelRatio: number,
): boolean {
  const width = Math.max(1, Math.round(bounds.w * pixelRatio))
  const height = Math.max(1, Math.round(bounds.h * pixelRatio))
  const kept = canvas.width === width && canvas.height === height
  if (!kept) {
    canvas.width = width
    canvas.height = height
  }
  const context = canvas.getContext('2d')!
  context.clearRect(0, 0, width, height)
  context.drawImage(image, bounds.x - region.x, bounds.y - region.y, bounds.w, bounds.h, 0, 0, width, height)
  return kept
}
