import { detectOfficialRuntime } from '../detection'

let official: boolean | null = null

/**
 * True when the official implementation has to be left entirely alone: a native
 * runtime is present, or the signals are contradictory. Evaluated once, because
 * a component must not switch between implementations during its life.
 */
export function officialRuntimeInCharge(): boolean {
  if (typeof window === 'undefined') return false
  if (official === null) {
    const { decision } = detectOfficialRuntime()
    official = decision === 'official-runtime' || decision === 'inconclusive'
  }
  return official
}
