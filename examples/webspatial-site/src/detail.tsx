import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import './compat'
import './style.css'

function Detail() {
  const [likes, setLikes] = useState(0)
  return (
    <main className="detail">
      <h1>詳細ページ</h1>
      <p id="from">from: {new URLSearchParams(location.search).get('from')}</p>
      <div className="card lifted" enable-xr>
        <button id="like" onClick={() => setLikes(value => value + 1)}>いいね {likes}</button>
      </div>
      <button id="close" onClick={() => window.close()}>閉じる</button>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Detail />)
