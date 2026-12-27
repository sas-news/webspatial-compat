import type { ElementType, Key } from 'react'
import * as react from 'react/jsx-runtime'
import { prepareOnServer } from './jsx-server'

export type { JSX } from '@webspatial/react-sdk/jsx-runtime'
export const Fragment = react.Fragment

export function jsx(type: ElementType, props: Record<string, any>, key?: Key) {
  const next = prepareOnServer(type, props)
  return react.jsx(next.type, next.props, key)
}

export function jsxs(type: ElementType, props: Record<string, any>, key?: Key) {
  const next = prepareOnServer(type, props)
  return react.jsxs(next.type, next.props, key)
}
