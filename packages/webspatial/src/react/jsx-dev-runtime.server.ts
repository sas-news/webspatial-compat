import type { ElementType, Key } from 'react'
import * as react from 'react/jsx-dev-runtime'
import { prepareOnServer } from './jsx-server'

export type { JSX } from '@webspatial/react-sdk/jsx-dev-runtime'
export const Fragment = react.Fragment

export function jsxDEV(
  type: ElementType, props: Record<string, any>, key: Key | undefined, isStatic: boolean,
  source?: react.JSXSource, self?: unknown,
) {
  const next = prepareOnServer(type, props)
  return react.jsxDEV(next.type, next.props, key, isStatic, source, self)
}
