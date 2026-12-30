# WebSpatial Compat

WebXRはあるがWebSpatial Runtimeのないヘッドセットで、[WebSpatial](https://webspatial.dev)のサイトを立体表示します。WebXRに対応したすべてのヘッドセットを目標にしています。実機で試したのは、今のところMeta Quest 2だけです。

[**デモ**](https://sas-news.github.io/webspatial-compat/)（英語） · [**使い方**](packages/webspatial/README.ja.md) · [English](README.md)

サイトにこのパッケージを加えると、そのブラウザにボタンが1つ出ます。押すと、`enable-xr`を付けた要素が奥行きのある面に、`<Model>`と`<Reality>`が3Dになり、リンクは別のウィンドウで開きます。操作は元のページへ届くので、サイトのコードはそのままで動きます。

WebXRのないブラウザと、公式Runtimeのある機器では何もしません。

> **実験段階です。** ウィンドウ、3D、手の操作、文字入力は1台のQuest 2で動きました。ほかの多くはエミュレータだけの確認で、実際のWebSpatial Runtime上では試していません。`npm install webspatial-compat` で入ります。

詳しい資料は英語です: [API互換性](docs/compatibility.md)、[制限](docs/limitations.md)、[仕組み](docs/architecture.md)、[テスト結果](docs/testing.md)

[MITライセンス](LICENSE)。WebSpatialやMetaとは関係のない、独立したプロジェクトです。
