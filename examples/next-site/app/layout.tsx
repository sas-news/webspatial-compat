import type { ReactNode } from 'react'
import { StartCompat } from '../components/StartCompat'
import './style.css'

export const metadata = {
  title: 'Spatial Next.js sample',
  description: 'A Next.js site written for WebSpatial, with a WebXR fallback',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <StartCompat />
      </body>
    </html>
  )
}
