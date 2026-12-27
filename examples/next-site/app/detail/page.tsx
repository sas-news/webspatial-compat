import Link from 'next/link'

export default function Detail() {
  return (
    <main>
      <h1>Second page</h1>
      <section id="detail" className="card server" enable-xr>
        <h2>Reached without leaving the session</h2>
        <Link id="to-home" href="/">Back to the first page</Link>
      </section>
    </main>
  )
}
