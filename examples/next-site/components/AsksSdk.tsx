'use client'

import { Spatial } from '@webspatial/core-sdk'
import { useEffect, useState } from 'react'

/** Many sites look different when the SDK says that they run in WebSpatial. */
export function AsksSdk() {
  const [spatial, setSpatial] = useState(false)
  useEffect(() => setSpatial(new Spatial().runInSpatialWeb()), [])
  return <p id="answer">{spatial ? 'spatial version' : 'flat version'}</p>
}
