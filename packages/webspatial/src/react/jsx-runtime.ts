import type { ElementType, Key } from 'react'
import * as official from '@webspatial/react-sdk/jsx-runtime'
import { prepare } from './jsx-shared'

export type { JSX } from '@webspatial/react-sdk/jsx-runtime'
export const Fragment = official.Fragment

type Factory = (type: ElementType, props: unknown, key?: Key) => any

export function jsx(type: ElementType, props: Record<string, any>, key?: Key) {
  const next = prepare(type, props)
  return (official.jsx as Factory)(next.type, next.props, key)
}

export function jsxs(type: ElementType, props: Record<string, any>, key?: Key) {
  const next = prepare(type, props)
  return (official.jsxs as Factory)(next.type, next.props, key)
}
