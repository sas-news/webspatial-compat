import type { ElementType, Key } from 'react'
import * as official from '@webspatial/react-sdk/jsx-dev-runtime'
import { prepare } from './jsx-shared'

export type { JSX } from '@webspatial/react-sdk/jsx-runtime'
export const Fragment = (official as { Fragment?: unknown }).Fragment

export function jsxDEV(
  type: ElementType, props: Record<string, any>, key: Key,
  isStatic: boolean, source?: any, self?: unknown,
) {
  const next = prepare(type, props)
  return (official.jsxDEV as (...args: unknown[]) => any)(
    next.type, next.props, key, isStatic, source, self,
  )
}
