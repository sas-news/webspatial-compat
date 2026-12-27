import { viewportSize } from './layers'
import type { ResourceCache } from './resources'

/** State attributes that stand in for pseudo-classes a cloned document lacks. */
export const STATE = {
  root: 'data-sc-root',
  open: 'data-sc-open',
  hover: 'data-sc-h',
  active: 'data-sc-a',
  focus: 'data-sc-f',
  focusWithin: 'data-sc-fw',
  shadow: 'data-sc-sh',
  owner: 'data-sc-o',
} as const

const URL_PATTERN = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"'\s]*))\s*\)/g

/** Replace every `url()` with an absolute, resolvable marker or data URL. */
export function mapUrls(css: string, map: (url: string) => string): string {
  if (!css.includes('url(')) return css
  return css.replace(URL_PATTERN, (_all, dq, sq, raw) => {
    const url = String(dq ?? sq ?? raw ?? '').replace(/\\(.)/g, '$1')
    // Same-document references (SVG filters, clip paths) keep working as-is.
    if (url.startsWith('#')) return `url("${url}")`
    return `url("${map(url)}")`
  })
}

const VIEWPORT_UNIT = /(^|[\s(,:+*/])(-?(?:\d+\.?\d*|\.\d+))[dsl]?v(w|h|min|max|i|b)\b/g

/** `vh` and the like in px: within an image they would mean the size of the image. */
export function fixViewportUnits(css: string, { width, height }: { width: number; height: number }): string {
  if (!/\d[dsl]?v[whmib]/.test(css)) return css
  const sizes: Record<string, number> = {
    w: width, i: width, h: height, b: height, min: Math.min(width, height), max: Math.max(width, height),
  }
  return css.replace(VIEWPORT_UNIT, (_all, before: string, value: string, unit: string) =>
    `${before}${+((Number(value) * sizes[unit]!) / 100).toFixed(4)}px`)
}

export function absoluteUrl(url: string, base: string): string {
  try {
    return new URL(url, base).href
  } catch {
    return url
  }
}

/**
 * Rewrites pseudo-classes whose meaning is lost once the document is rendered as
 * an image. Attribute selectors keep the original (0,1,0) specificity. Escaped
 * class names such as Tailwind's `.hover\:x` are left alone.
 */
export function rewriteSelector(selector: string): string {
  if (!selector.includes(':')) return selector
  return selector
    .replace(/(?<!\\):root\b/g, `[${STATE.root}]`)
    .replace(/(?<!\\):hover\b/g, `[${STATE.hover}]`)
    .replace(/(?<!\\):active\b(?!-)/g, `[${STATE.active}]`)
    .replace(/(?<!\\):focus-within\b/g, `[${STATE.focusWithin}]`)
    .replace(/(?<!\\):focus-visible\b/g, `[${STATE.focus}]`)
    .replace(/(?<!\\):focus\b(?!-)/g, `[${STATE.focus}]`)
}

function normalizeFamily(value: string) {
  return value.trim().replace(/^["']|["']$/g, '').toLowerCase()
}

function normalizeRange(value: string) {
  return value.toLowerCase().replace(/\s+/g, '')
}

function fontIsLoaded(rule: CSSFontFaceRule, doc: Document): boolean {
  const family = normalizeFamily(rule.style.getPropertyValue('font-family'))
  const range = normalizeRange(
    rule.style.getPropertyValue('unicode-range') || 'U+0-10FFFF',
  )
  let sameFamily = false
  let loaded = false
  doc.fonts?.forEach(face => {
    if (normalizeFamily(face.family) !== family) return
    sameFamily = true
    if (
      face.status === 'loaded' &&
      (normalizeRange(face.unicodeRange) === range || range === 'u+0-10ffff')
    ) {
      loaded = true
    }
  })
  return sameFamily && loaded
}

/** Whether a rule applies to anything, so unused background images stay unfetched. */
function selectorIsUsed(selector: string, root: ParentNode): boolean {
  const plain = selector
    .replace(/::[\w-]+(\([^)]*\))?/g, '')
    .replace(/(?<!\\):(hover|active|focus-within|focus-visible|focus)\b/g, '')
  try {
    return root.querySelector(plain.trim() || '*') !== null
  } catch {
    return true
  }
}

export interface FlattenContext {
  win: Window
  doc: Document
  resources: ResourceCache
  onIssue: (code: string, message: string) => void
}

function flattenRules(
  rules: CSSRuleList,
  base: string,
  scope: ParentNode,
  ctx: FlattenContext,
  out: string[],
) {
  const { win, doc, resources } = ctx
  for (const rule of Array.from(rules)) {
    // Compare by name: stylesheets of an iframe belong to another realm.
    switch (rule.constructor.name) {
      case 'CSSStyleRule': {
        const styleRule = rule as CSSStyleRule
        const selector = styleRule.selectorText
        let text = styleRule.cssText
        const brace = text.indexOf('{')
        text = rewriteSelector(text.slice(0, brace)) + fixViewportUnits(text.slice(brace), viewportSize(win))
        if (styleRule.cssRules?.length) text = rewriteSelector(text)
        if (text.includes('url(')) {
          const used = selectorIsUsed(selector, scope)
          text = mapUrls(text, url =>
            used ? resources.css(absoluteUrl(url, base)) : '',
          )
        }
        out.push(text)
        break
      }
      case 'CSSMediaRule': {
        // Evaluated here, not in the image: colour scheme, hover capability and
        // resolution are those of the page, not of an isolated SVG document.
        const media = rule as CSSMediaRule
        if (win.matchMedia(media.media.mediaText || 'all').matches) {
          flattenRules(media.cssRules, base, scope, ctx, out)
        }
        break
      }
      case 'CSSImportRule': {
        const imported = rule as CSSImportRule
        const matches = win.matchMedia(imported.media.mediaText || 'all').matches
        if (!matches || !imported.styleSheet) break
        const inner: string[] = []
        flattenSheet(imported.styleSheet, base, scope, ctx, inner)
        const layer = (imported as { layerName?: string | null }).layerName
        if (layer == null) out.push(...inner)
        else out.push(`@layer ${layer} {`, ...inner, '}')
        break
      }
      case 'CSSFontFaceRule':
        if (fontIsLoaded(rule as CSSFontFaceRule, doc)) {
          out.push(
            mapUrls(rule.cssText, url => resources.css(absoluteUrl(url, base))),
          )
        }
        break
      case 'CSSKeyframesRule':
      case 'CSSPageRule':
      case 'CSSNamespaceRule':
      case 'CSSViewTransitionRule':
        break
      default: {
        const group = rule as CSSGroupingRule
        if (group.cssRules && rule.cssText.includes('{')) {
          out.push(rewriteSelector(rule.cssText.slice(0, rule.cssText.indexOf('{') + 1)))
          flattenRules(group.cssRules, base, scope, ctx, out)
          out.push('}')
        } else {
          out.push(rule.cssText)
        }
      }
    }
  }
}

function flattenSheet(
  sheet: CSSStyleSheet,
  parentBase: string,
  scope: ParentNode,
  ctx: FlattenContext,
  out: string[],
) {
  if (sheet.disabled) return
  const media = sheet.media?.mediaText
  if (media && !ctx.win.matchMedia(media).matches) return
  const base = sheet.href ?? parentBase
  let rules: CSSRuleList | null = null
  try {
    rules = sheet.cssRules
  } catch {
    // A cross-origin sheet hides its rules; read it again through CORS.
    rules = sheet.href ? ctx.resources.sheet(sheet.href, ctx.win) : null
    if (!rules) {
      ctx.onIssue(
        'stylesheet-unreadable',
        `Cross-origin stylesheet is not readable (no CORS): ${sheet.href}`,
      )
    }
  }
  if (rules) flattenRules(rules, base, scope, ctx, out)
}

export function flattenSheets(
  root: Document | ShadowRoot,
  ctx: FlattenContext,
): string {
  const out: string[] = []
  const base = ctx.doc.baseURI
  for (const sheet of Array.from(root.styleSheets)) {
    flattenSheet(sheet, base, root, ctx, out)
  }
  for (const sheet of root.adoptedStyleSheets ?? []) {
    flattenSheet(sheet, base, root, ctx, out)
  }
  return out.join('\n')
}

/** Cheap change signal that also notices `insertRule()` (CSS-in-JS). */
export function sheetSignature(root: Document): string {
  let signature = ''
  for (const sheet of [
    ...Array.from(root.styleSheets),
    ...(root.adoptedStyleSheets ?? []),
  ]) {
    let count = -1
    try {
      count = sheet.cssRules.length
    } catch {
      // Cross-origin: identity is enough.
    }
    signature += `${sheet.href ?? ''}:${count}:${sheet.disabled ? 0 : 1};`
  }
  return signature
}
