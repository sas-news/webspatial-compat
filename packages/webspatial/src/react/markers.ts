const CLASS_FLAG = '__enableXr__'

/**
 * Recognizes the same three markers as the official JSX runtime and removes
 * them; null if there are none. Props are copied, because React may freeze them.
 */
export function takeMarkers(props: Record<string, any> | null): Record<string, any> | null {
  if (!props) return null
  const attribute = 'enable-xr' in props
  const style = props.style
  const styled = typeof style === 'object' && style !== null && 'enableXr' in style
  const classed =
    typeof props.className === 'string' &&
    props.className.split(' ').includes(CLASS_FLAG)
  if (!attribute && !styled && !classed) return null
  const next = { ...props }
  delete next['enable-xr']
  delete next['enable-xr-monitor'] // Layout is re-read on every change anyway.
  if (styled) {
    const { enableXr: _flag, ...rest } = style
    next.style = rest
  }
  if (classed) {
    next.className = props.className
      .split(' ').filter((token: string) => token !== CLASS_FLAG).join(' ')
  }
  return next
}
