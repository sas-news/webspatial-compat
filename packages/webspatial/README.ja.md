# webspatial-compat

[English](README.md)

WebSpatial Runtimeを持たないXRブラウザで、WebSpatial対応サイトをWebXRの空間表示に切り替えられるようにするパッケージです。WebXRに対応したすべてのヘッドセットを目標にしています。実機で試したのは、今のところMeta Quest 2だけです。

> **実験段階で、実機での確認は一部だけです。** 何をどこで試したかは[テスト結果（英語）](https://github.com/sas-news/webspatial-compat/blob/main/docs/testing.md)にあります。`npm install webspatial-compat` で入ります。

## 導入（Vite + React）

前提: `@webspatial/react-sdk` 1.7以上または2.x、React 18以上。React 18／19とVite 6／8でエミュレータ検証済み。公式の`@webspatial/vite-plugin`とも併用できます。

```ts
// vite.config.ts
import react from '@vitejs/plugin-react'
import { spatialCompat } from 'webspatial-compat/vite'

export default defineConfig({
  plugins: [spatialCompat(), react({ jsxImportSource: '@webspatial/react-sdk' })],
})
```

```ts
// アプリの入口
import { SpatialCompat } from 'webspatial-compat'

SpatialCompat.initialize({ fallback: 'webxr', showEnterButton: true })
```

`enable-xr`、`--xr-back`、`<Reality>`などを使うコンポーネントは変更しません。プラグインは`@webspatial/react-sdk`のimportを互換層経由に差し替えます。公式Runtimeがあれば、互換層はそのまま公式実装へ渡します。

Next.jsでは設定を`withSpatialCompat()`で包みます。Turbopackとwebpack、App RouterとPages Routerに対応します。

```js
// next.config.mjs
import { withSpatialCompat } from 'webspatial-compat/next'

export default withSpatialCompat({ /* 元の設定 */ })
```

`SpatialCompat.initialize()`は、クライアントコンポーネントの`useEffect`から呼びます。Next.jsを使わないwebpackでは`webspatial-compat/webpack`のプラグインを使います。必要な追加設定と検証した組み合わせは[英語版](README.md#setup)にあります。

Reactを使わないサイトでは、`--xr-back`か`--xr-background-material`を指定した要素を自動で空間化します。

WebXRは安全なコンテキストを要求します。実機から開くときはHTTPS、または`adb reverse`経由の`localhost`を使ってください。

## 環境ごとの動作

| 環境 | 動作 |
| --- | --- |
| 公式WebSpatial Runtimeあり | 何もしない |
| WebXRの`immersive-vr`が使えるブラウザ | 右下に「VR」ボタンを1つ表示。押すまで表示は変わらない |
| それ以外 | 何も表示せず、Three.jsとVRランタイムも読み込まない |

## VR内の操作

| 操作 | 動作 |
| --- | --- |
| トリガー／ピンチ | クリック、タップ。押したまま動かすとスクロール。要素がドラッグに対応していればドラッグ |
| スティック | 光線を当てたウィンドウをスクロール。ウィンドウをつかんでいる間は前後移動と拡大縮小 |
| グリップ、または下のバーをつかむ | ウィンドウ移動。位置は次回も使う |
| 下の「✕」 | そのシーンだけを閉じる（公式Runtimeと同じ）。最後の1つなら空間モードを終了 |
| 下の「MR」／「VR」 | 周囲の部屋の表示と仮想空間を切り替え（対応機のみ）。選択は次回も使う |
| 上の「←」「→」「↻」 | 戻る、進む、再読み込み |
| 右下の角をつかむ | ページの大きさを変更し、離すと並び直す（ページが開いたウィンドウなど。タブのページ自体は不可） |
| 右のスクロールバー | ページのどこにいるかを表示。つかんで動かすか、空いた所を押すとそこへ移動 |
| 入力欄をクリック | キーボードを開き、押した位置に文字カーソルを置く |
| 空白キーを押したまま左右へ | 文字カーソルを1文字ずつ動かす |
| キーを押したまま上へ | 数字やアクセント記号付き文字を選ぶ |
| キーボードの下のバー、またはグリップ | キーボードを移動。位置は次回も使う |
| 要素をトリガーでつかみ、もう片方のトリガーも引く | その要素の回転、拡大縮小（サイトが対応している場合） |
| 両手のグリップで同じウィンドウをつかむ | ウィンドウの拡大縮小 |

## API

`initialize(options)`は`Promise<SpatialCompatController>`を返します。

| オプション | 既定値 | 内容 |
| --- | --- | --- |
| `fallback` | なし | `'webxr'`を指定したときだけ有効 |
| `showEnterButton` | `false` | 開始ボタンの表示 |
| `modes` | なし | 指定すると`'vr'`、`'mr'`ごとに別のボタンを出す。既定はボタン1つで、部屋の表示は中で切り替える（Quest 2では白黒） |
| `buttonLabel` | `VR` | 最初のボタンの文字 |
| `spatial.distance` | `1.4` | シーンまでの距離（m） |
| `spatial.windowScale` | `1.6` | 1360px = 1mに対する拡大率 |
| `spatial.pixelRatio` | 自動（1〜2） | CSS 1pxあたりのテクスチャ画素。描き直しにかかる時間で調整 |
| `spatial.resolutionScale` | 自動（約0.8〜1.35） | ヘッドセットの推奨解像度に対する倍率。フレームの遅れで調整 |
| `spatial.foveation` | 自動 | 0（鮮明）〜1（軽い） |
| `spatial.surroundings` | 前回の選択（初回は`'room'`） | 開始時の周囲。`'virtual'`か`'room'` |
| `spatial.page` | `'auto'` | `'live'`は今のページをそのまま、`'reopen'`は同じURLを立体版として開き直して表示。`'auto'`は、ページが「WebSpatialの中か」をSDKで調べていたときだけ開き直す |
| `spatial.keyboard` | `'auto'` | `'built-in'`は空間内のキーボード、`'system'`はヘッドセットの標準キーボード。`'auto'`は、標準キーボードがありページにフォーカスもあるときだけ標準を使う |
| `spatial.onEvent` | なし | 動作記録を1件ごとに受け取る。クラッシュの調査用 |
| `spatial.background` | 自動 | 周囲の色 |
| `spatial.rememberPlacement` | `true` | 位置を`localStorage`に保存 |
| `spatial.cssDiscovery` | `true` | CSS指定だけの要素も空間化 |
| `spatial.onIssue` | なし | 再現できなかった機能の通知 |

| コントローラー | 内容 |
| --- | --- |
| `start()` / `end()` / `destroy()` | セッション操作。`start()`はユーザー操作の中で呼ぶ。`{ mode: 'vr' }`か`{ mode: 'mr' }`で種類を固定 |
| `getState()` / `subscribe()` | 状態 |
| `getScenes()` | 開いているシーン、面の数、直近の取り込み時間 |
| `modes` | この端末で使える表示方法 |
| `getDiagnostics()` | フレームレート、描き直し時間、入力イベントの記録（入力内容は含まない）。終了後も読める |
| `getCompatibilityIssues()` | 再現できなかった機能の一覧 |

### 開始ボタンを変える

CSSで上書きできます。

```css
button.spatial-compat-button { background: #0a7; border-radius: 999px; }
```

自前のボタンを使う場合は`showEnterButton`を付けず、クリック処理の中で`start()`を呼びます。

```ts
const compat = await SpatialCompat.initialize({ fallback: 'webxr' })
if (compat.modes.includes('vr')) {
  myButton.hidden = false
  myButton.onclick = () => compat.start()
}
```

`pixelRatio`、`resolutionScale`、`foveation`は、値を指定するとその項目だけ固定になります。

対応範囲は[互換性一覧](https://github.com/sas-news/webspatial-compat/blob/main/docs/compatibility.md)、制限は[制限](https://github.com/sas-news/webspatial-compat/blob/main/docs/limitations.md)、仕組みは[設計](https://github.com/sas-news/webspatial-compat/blob/main/docs/architecture.md)にあります（いずれも英語）。
