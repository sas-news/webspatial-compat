'use client'

import { useEffect } from 'react'
import { SpatialCompat } from '@spatial-compat/webspatial'

type Controller = Awaited<ReturnType<typeof SpatialCompat.initialize>>
declare global {
  interface Window {
    /** Exposed for the automated checks. */
    compat?: Controller
  }
}

let started: Promise<Controller> | null = null

/** The only code this site has for headsets without WebSpatial. */
export function StartCompat() {
  useEffect(() => {
    started ??= SpatialCompat.initialize({ fallback: 'webxr', showEnterButton: true })
    void started.then(compat => { window.compat = compat })
  }, [])
  return null
}
