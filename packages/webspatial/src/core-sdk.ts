/**
 * Drop-in for `@webspatial/core-sdk`. Only the question whether the page is being
 * shown in space gets another answer; everything else is the official export.
 */
import * as official from '@webspatial/core-sdk'
import { askedAsSpatialPage } from './spatial/registry'

export * from '@webspatial/core-sdk'

export class Spatial extends official.Spatial {
  override runInSpatialWeb(): boolean {
    return super.runInSpatialWeb() || (typeof window !== 'undefined' && askedAsSpatialPage(window))
  }

  /** The session is a channel to the official runtime; there is none without it. */
  override requestSession() {
    return super.runInSpatialWeb() ? super.requestSession() : null
  }
}
