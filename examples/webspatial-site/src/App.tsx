// Ordinary WebSpatial code: nothing in this file refers to the compatibility layer.
import { useRef, useState } from 'react'
import {
  AttachmentAsset, AttachmentEntity, Box, Entity, Material, Model, Reality, Sphere, World, initScene,
} from '@webspatial/react-sdk'
import type {
  SpatialDragEvent,
  SpatialMagnifyEvent,
  SpatialRotateEvent,
  SpatialTapEvent,
} from '@webspatial/react-sdk'

declare const __BUILD__: string

const GOODS = [
  ['🪑', '木の椅子', 4800], ['💡', '卓上ライト', 3200], ['🪴', '観葉植物', 1500], ['☕', 'マグカップ', 900],
  ['🎧', 'ヘッドホン', 12800], ['⏰', '目覚まし時計', 2400], ['🧸', 'ぬいぐるみ', 1900], ['📷', 'カメラ', 39800],
  ['🎒', 'リュック', 6900], ['🧣', 'マフラー', 2800], ['🎲', 'ボードゲーム', 4200], ['🚲', '自転車', 25800],
] as const

export function App() {
  const [cart, setCart] = useState<string[]>([])
  const [count, setCount] = useState(0)
  const [name, setName] = useState('')
  const [volume, setVolume] = useState(30)
  const [agree, setAgree] = useState(false)
  const [taps, setTaps] = useState('')
  const [drag, setDrag] = useState({ x: 0, y: 0, z: 0 })
  const [pinch, setPinch] = useState({ scale: 1, angle: 0 })
  // Gesture events count from the start of their gesture, not of the page.
  const moved = useRef(drag)
  const pinched = useRef(pinch)
  const [color, setColor] = useState('#ff7a45')

  const endPinch = () => setPinch(value => (pinched.current = value))

  const reset = () => {
    setDrag({ x: 0, y: 0, z: 0 })
    setPinch(pinched.current = { scale: 1, angle: 0 })
  }

  const openDetail = () => {
    initScene('detail', previous => ({
      ...previous,
      defaultSize: { width: 520, height: 420 },
    }))
    window.open('detail.html?from=button', 'detail')
  }

  return (
    <main>
      <header>
        <h1>空間ショップ</h1>
        <nav>
          <a href="detail.html?from=link">この場で開く</a>
          <a id="blank" href="detail.html?from=blank" target="_blank">新しいウィンドウ</a>
        </nav>
      </header>
      <p id="build">版: {__BUILD__}</p>

      <p id="others">
        他の人が作ったサイト:{' '}
        <a href="sites/shop/">3Dショップ</a>{' '}
        <a href="sites/minesweeper/minefield/?difficulty=beginner&mode=3d">3Dマインスイーパー</a>{' '}
        <a href="next/">Next.jsのサンプル（英語）</a>
      </p>

      <div className="columns">
        <section className="card lifted" enable-xr>
          <h2>カウンター</h2>
          <button id="count" onClick={() => setCount(value => value + 1)}>
            押した回数 {count}
          </button>
          <span className="badge" enable-xr>NEW</span>
        </section>

        <section className="card tilted" enable-xr>
          <h2>設定</h2>
          <label>
            名前
            <input id="name" value={name} onChange={e => setName(e.target.value)} placeholder="入力してください" />
          </label>
          <label>
            音量 {volume}
            <input id="volume" type="range" value={volume} onChange={e => setVolume(Number(e.target.value))} />
          </label>
          <label className="row">
            <input id="agree" type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />
            同意する {agree ? '✓' : ''}
          </label>
        </section>

        <section
          id="draggable"
          className="card draggable"
          enable-xr
          style={{ transform: `translate3d(${drag.x}px, ${drag.y}px, ${drag.z}px) rotate(${pinch.angle}rad) scale(${pinch.scale})` }}
          onSpatialTap={(e: SpatialTapEvent) => setTaps(`${Math.round(e.offsetX)}, ${Math.round(e.offsetY)}`)}
          onSpatialDragStart={() => { moved.current = drag }}
          onSpatialDrag={(e: SpatialDragEvent) =>
            setDrag({
              x: moved.current.x + e.translationX,
              y: moved.current.y + e.translationY,
              z: moved.current.z + e.translationZ,
            })}
          onSpatialMagnify={(e: SpatialMagnifyEvent) =>
            setPinch(value => ({ ...value, scale: pinched.current.scale * e.magnification }))}
          onSpatialMagnifyEnd={endPinch}
          onSpatialRotate={(e: SpatialRotateEvent) =>
            setPinch(value => ({ ...value, angle: pinched.current.angle + 2 * Math.atan2(e.quaternion.z, e.quaternion.w) }))}
          onSpatialRotateEnd={endPinch}
          spatialEventOptions={{ constrainedToAxis: [0, 0, 1] }}
        >
          <h2>つかんで動かす</h2>
          <p id="taps">タップ位置: {taps || 'なし'}</p>
          {(drag.x || drag.y || drag.z || pinch.scale !== 1 || pinch.angle) ? (
            <button id="reset" onClick={reset}>元の位置に戻す</button>
          ) : null}
          <button id="open" onClick={openDetail}>詳細を別シーンで開く</button>
        </section>
      </div>

      <div className="stage">
        <Reality id="reality" className="reality">
          <Material id="main" type="unlit" color={color} />
          <Material id="ball" type="unlit" color="#4cc2ff" transparent opacity={0.8} />
          <AttachmentAsset id="box-label">
            <div className="label">
              <span id="box-color">箱の色 {color}</span>
              <button id="paint" onClick={() => setColor('#b48cff')}>紫にする</button>
            </div>
          </AttachmentAsset>
          <World>
            <Entity position={{ x: 0, y: 0.085, z: 0.03 }}>
              <AttachmentEntity
                attachment="box-label" width={0.24} height={0.04}
                cornerRadius={14} backgroundMaterial="regular"
              />
            </Entity>
            <Box
              id="box" materials={['main']} width={0.08} height={0.08} depth={0.08}
              rotation={{ x: 23, y: 34, z: 0 }} position={{ x: -0.06, y: 0, z: 0 }}
              // Every entity takes these handlers; the 2.0 types only list them on ModelEntity.
              {...{ onSpatialTap: () => setColor('#7ddc5a') }}
            />
            <Sphere materials={['ball']} radius={0.04} position={{ x: 0.07, y: 0, z: 0 }} />
          </World>
        </Reality>
        <Model id="model" className="model" enable-xr src="pyramid.glb" />
      </div>
      <p className="tail">この文は通常のページ面に描かれます。{'　'}The quick brown fox.</p>
      <h2>商品一覧</h2>
      <div className="goods">
        {GOODS.map(([icon, title, price]) => (
          <article key={title} className="card">
            <span className="icon">{icon}</span>
            <h3>{title}</h3>
            <button onClick={() => setCart(items => [...items, title])}>{price}円 カゴへ</button>
          </article>
        ))}
      </div>
      <p id="bottom">カゴ: {cart.length ? cart.join('、') : '空です'}</p>
    </main>
  )
}
