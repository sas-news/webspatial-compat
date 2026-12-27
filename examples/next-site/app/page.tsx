// A Server Component: spatial elements work here without 'use client'.
import Link from 'next/link'
import { Counter } from '../components/Counter'
import { Scene } from '../components/Scene'

export default function Home() {
  return (
    <main>
      <h1>Spatial Next.js sample</h1>
      <p>App Router, Server Components and the WebSpatial SDK.{process.env.BUILD && ` Build ${process.env.BUILD}`}</p>
      <div className="columns">
        <section id="server" className="card server" enable-xr>
          <h2>Server Component</h2>
          <p>This panel is rendered on the server.</p>
          <Link id="to-detail" href="/detail/">Open the second page</Link>
        </section>
        <Counter />
        <section id="styled" className="card" style={{ enableXr: true, '--xr-back': 30 } as React.CSSProperties}>
          <h2>Marked by style</h2>
          <p>Also from the server.</p>
        </section>
      </div>
      <Scene />
    </main>
  )
}
