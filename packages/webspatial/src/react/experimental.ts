'use client'

/** Drop-in for `@webspatial/react-sdk/experimental`, which exists from 2.0 on. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import * as official from '@webspatial/react-sdk/experimental'
import { officialRuntimeInCharge } from './detect'
import { ElementPlayer, EntityPlayer } from './motion'
import type { Player } from './motion'
import { useIsomorphicLayoutEffect } from './spatialized'

export * from '@webspatial/react-sdk/experimental'

function usePlayer<P extends Player<any>>(create: () => P, config: object): P {
  const [player] = useState(create)
  useSyncExternalStore(player.subscribe, player.getVersion, player.getVersion)
  useIsomorphicLayoutEffect(() => player.update(config))
  useEffect(() => player.mount(), [player])
  return player
}

/** The choice is fixed per component instance, so the order of hooks is stable. */
const useOfficial = () => useState(officialRuntimeInCharge)[0]

/**
 * Plays during a session. On the ordinary page nothing moves and `style` is empty,
 * as where the official Runtime has no animations.
 */
export const useAnimation: typeof official.useAnimation = config => {
  if (useOfficial()) return official.useAnimation(config)
  const player = usePlayer(() => new ElementPlayer(config), config)
  return [player, player.api, player.style] as unknown as ReturnType<typeof official.useAnimation>
}

/** With the commands and results of 2.0, and those announced for the version after it. */
export const useEntityAnimation: typeof official.useEntityAnimation = config => {
  if (useOfficial()) return official.useEntityAnimation(config)
  const player = usePlayer(() => new EntityPlayer(config), config)
  const [api] = useState(() => Object.defineProperties(
    { set: player.set }, Object.getOwnPropertyDescriptors(player.api)))
  return [player, api, player.entityProps] as unknown as ReturnType<typeof official.useEntityAnimation>
}
