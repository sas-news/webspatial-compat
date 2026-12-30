import type { SceneConfig } from './registry'

export interface SceneDefaults {
  window?: SceneConfig
  volume?: SceneConfig
}

const SIZES = [['default_size', 'defaultSize'], ['resizability', 'resizability']] as const
const camel = (name: string) => name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
const isObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Of two spellings in one object, the one with underscores counts. */
const either = (from: Record<string, any>, snake: string) => from[snake] ?? from[camel(snake)]

function read(from: unknown): SceneConfig {
  if (!isObject(from)) return {}
  const config: SceneConfig = {}
  for (const [key, name] of SIZES) {
    const given = either(from, key)
    if (!isObject(given)) continue
    const plain = Object.entries(given).filter(([k]) => !k.includes('_'))
    const underscored = Object.entries(given).filter(([k]) => k.includes('_')).map(([k, v]) => [camel(k), v])
    config[name] = Object.fromEntries([...plain, ...underscored])
  }
  return config
}

/** `xr_spatial_scene` of a web app manifest: sizes of windows that the page opens. */
export function sceneDefaults(manifest: unknown): SceneDefaults {
  const own = isObject(manifest) ? manifest.xr_spatial_scene : null
  if (!isObject(own)) return {}
  const general = read(own)
  const special = isObject(own.overrides) ? own.overrides : {}
  const merged = (key: string) => {
    const over = read(either(special, key))
    const result: SceneConfig = {}
    for (const [, name] of SIZES) {
      if (general[name] || over[name]) result[name] = { ...general[name] as object, ...over[name] as object }
    }
    return Object.keys(result).length > 0 ? result : undefined
  }
  const [window, volume] = [merged('window_scene'), merged('volume_scene')]
  return { ...(window && { window }), ...(volume && { volume }) }
}

export async function loadSceneDefaults(doc: Document): Promise<SceneDefaults> {
  const link = doc.querySelector<HTMLLinkElement>('link[rel~="manifest"]')
  if (!link?.href) return {}
  try {
    const response = await fetch(link.href, {
      credentials: link.crossOrigin === 'use-credentials' ? 'include' : 'same-origin',
    })
    return response.ok ? sceneDefaults(await response.json()) : {}
  } catch {
    return {} // Sizes only; the usual ones do as well.
  }
}
