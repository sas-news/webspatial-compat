import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ELEMENT_GROUPS, ENTITY_GROUPS, EntityPlayer, eased, parseMotion, sampleTrack,
} from '../src/react/motion'
import { getRegistry, setSessionBridge } from '../src/spatial/registry'
import type { EntityNode } from '../src/spatial/registry'

const element = (config: object) => parseMotion(config, ELEMENT_GROUPS, false)

describe('configurations', () => {
  it('eases like cubic-bezier()', () => {
    expect(eased('linear', 0.3)).toBe(0.3)
    expect(eased('easeInOut', 0.5)).toBeCloseTo(0.5, 5)
    expect(eased('easeIn', 0.5)).toBeCloseTo(0.3154, 3)
    expect(eased('easeOut', 0.5)).toBeCloseTo(0.6846, 3)
  })

  it('takes two ends, or a timeline that then wins', () => {
    const simple = element({ from: { opacity: 0 }, to: { opacity: 1 } })
    expect(simple).toMatchObject({ duration: 0.3, delay: 0, rate: 1, loop: 'once', autoStart: true })
    const { tracks } = element({
      from: { opacity: 1 }, to: { opacity: 1 }, duration: 4,
      timeline: {
        '100%': { transform: { translate: { z: 100 } } },
        '0%': { transform: { translate: { z: 0 } } },
        '25%': { transform: { translate: { z: 80 } } },
      },
    })
    expect([...tracks.keys()]).toEqual(['transform.translate.z'])
    const keys = tracks.get('transform.translate.z')!
    expect(sampleTrack(keys, 0.5, 0)).toBeCloseTo(40)
    expect(sampleTrack(keys, 1, 0)).toBe(80)
    expect(sampleTrack(keys, 4, 0)).toBe(100)
  })

  it('refuses what the SDK refuses', () => {
    const ends = { from: { opacity: 0 }, to: { opacity: 1 } }
    for (const wrong of [
      { to: { opacity: 1 } }, { from: {}, to: {} }, { from: { opacity: 0 }, to: { transform: { scale: { x: 2 } } } },
      { ...ends, duration: 0 }, { ...ends, delay: -1 }, { ...ends, playbackRate: 0 },
      { ...ends, timingFunction: 'bounce' }, { from: { opacity: 0 }, to: { opacity: 2 } },
      { timeline: { '0%': { opacity: 0 }, '100%': { opacity: 1 } } },
      { duration: 1, timeline: { '50%': { opacity: 0 }, '100%': { opacity: 1 } } },
    ]) expect(() => element(wrong), JSON.stringify(wrong)).toThrow()
  })

  it('entities may leave out one end', () => {
    const { tracks } = parseMotion({ to: { position: { x: 2 } }, timingFunction: 'linear' }, ENTITY_GROUPS, true)
    expect(sampleTrack(tracks.get('position.x')!, 0.15, 1)).toBeCloseTo(1.5)
  })
})

describe('playing', () => {
  let time = 0
  const registry = () => getRegistry(window)
  const at = (seconds: number) => {
    time = seconds * 1000
    for (const step of [...registry().motions]) step()
  }
  const box = (props: object = {}): EntityNode => ({
    type: 'box', props, parent: null, children: new Set(), events: {}, ref: null,
  })
  const inSpace = (yes: boolean) =>
    setSessionBridge(window, yes ? { pointsPerMeter: 1360, convertCoordinate: () => null } : null)

  beforeEach(() => {
    time = 0
    vi.stubGlobal('window', {})
    vi.spyOn(performance, 'now').mockImplementation(() => time)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('plays only in space, tells its states, and stays where it ends', () => {
    const calls: string[] = []
    const node = box({ position: { x: 1, y: 5 } })
    const player = new EntityPlayer({
      to: { position: { x: 3 } }, duration: 2, delay: 1, timingFunction: 'linear',
      onStart: () => calls.push('start'), onComplete: (values: any) => calls.push(`complete ${values.position.x}`),
    })
    const unmount = player.mount()
    player.attach(node)
    at(1)
    expect(player.playState).toBe('idle')
    expect(node.pose).toBeUndefined()

    inSpace(true)
    expect(player.playState).toBe('running')
    at(1.5)
    expect(calls).toEqual([])
    at(3)
    expect(calls).toEqual(['start'])
    expect(node.pose?.position).toEqual({ x: 2, y: 5, z: 0 })
    at(4.1)
    expect(calls).toEqual(['start', 'complete 3'])
    expect(player.api.finished).toBe(true)
    expect(player.entityProps.position).toEqual({ x: 3, y: 5, z: 0 })
    player.propsChanged()
    expect(node.pose?.position.x).toBe(3)
    node.props = { position: { x: 9 } }
    player.propsChanged()
    expect(node.pose).toBeNull()

    inSpace(false)
    expect(player.playState).toBe('idle')
    expect(player.entityProps).toEqual({})
    unmount()
    expect(registry().motions.size).toBe(0)
  })

  it('pauses, goes on, stops where it is, and goes back', () => {
    const node = box()
    const player = new EntityPlayer({
      from: { position: { x: 0 } }, to: { position: { x: 10 } }, duration: 10, timingFunction: 'linear', autoStart: false,
    })
    player.mount()
    player.attach(node)
    inSpace(true)
    expect(player.playState).toBe('idle')
    player.api.play()
    at(3)
    player.api.pause()
    at(8)
    expect(player.api.isPaused).toBe(true)
    expect(node.pose?.position.x).toBeCloseTo(3)
    player.api.play()
    at(10)
    expect(node.pose?.position.x).toBeCloseTo(5)
    player.api.stop()
    expect(player.playState).toBe('idle')
    expect(node.pose?.position.x).toBeCloseTo(5)
    player.api.reset()
    expect(node.pose?.position.x).toBe(0)
    player.set({ position: { x: 0, y: 7, z: 0 } })
    expect(node.pose?.position.y).toBe(7)
    player.api.finish()
    expect(node.pose?.position).toEqual({ x: 10, y: 7, z: 0 })
  })

  it('loops, there and back', () => {
    const run = (loop: unknown) => {
      time = 0
      const node = box()
      const player = new EntityPlayer({
        from: { position: { x: 0 } }, to: { position: { x: 10 } }, duration: 10, playbackRate: 2, timingFunction: 'linear', loop,
      })
      player.mount()
      player.attach(node)
      return [6, 11].map(second => {
        at(second)
        return node.pose!.position.x
      })
    }
    inSpace(true)
    expect(run(true).map(Math.round)).toEqual([2, 2])
    expect(run({ reverse: true }).map(Math.round)).toEqual([8, 2])
  })

  it('a changed target starts from where the entity is', () => {
    const node = box()
    const config = { from: { position: { x: 0 } }, to: { position: { x: 10 } }, duration: 10, timingFunction: 'linear' }
    const player = new EntityPlayer(config)
    player.mount()
    player.attach(node)
    inSpace(true)
    at(5)
    player.update({ ...config, onStart: () => {} })
    at(6)
    expect(node.pose?.position.x).toBeCloseTo(6)
    player.update({ ...config, to: { position: { x: 0 } } })
    at(11)
    expect(node.pose?.position.x).toBeCloseTo(3)
  })
})
