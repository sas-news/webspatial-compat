// The Pages Router, rendered on the server and hydrated as a whole.
import Head from 'next/head'
import { Counter } from '../components/Counter'
import { StartCompat } from '../components/StartCompat'

export default function Classic() {
  return (
    <main>
      <Head>
        <title>Pages Router</title>
        <link rel="icon" href={`${process.env.BASE_PATH ?? ''}/icon.svg`} />
      </Head>
      <h1>Pages Router</h1>
      <Counter />
      <StartCompat />
    </main>
  )
}
