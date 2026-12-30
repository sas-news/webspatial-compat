/** SDK 1.x has its own build plugins, which point imports at `/web` or `/default`. */
const OFFICIAL = /^@webspatial\/react-sdk(?:\/(?:web|default))?(\/jsx-(?:dev-)?runtime|\/experimental)?$/

/**
 * Where an import of the official SDK goes instead, as a path within this
 * package; null if it stays. The official packages keep using each other.
 */
export function redirectPath(source: string, importer: string | undefined, own: string): string | null {
  if (!importer || importer.startsWith(own)) return null
  if (source === '@webspatial/core-sdk') {
    return /[\\/]@webspatial[\\/]/.test(importer) ? null : 'core-sdk'
  }
  const match = OFFICIAL.exec(source)
  return match ? `react${match[1] ?? ''}` : null
}

export function redirect(source: string, importer: string | undefined, own: string): string | null {
  const path = redirectPath(source, importer, own)
  return path && `webspatial-compat/${path}`
}
