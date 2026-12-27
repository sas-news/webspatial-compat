/** Points an application's own imports of the core SDK at this package. */
export default function loader(source: string): string {
  return source.replace(/(['"])@webspatial\/core-sdk\1/g, '$1@spatial-compat/webspatial/core-sdk$1')
}
