import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'CIVIC product shell',
  description: 'Protected C1 CIVIC institutional shell. Fictional demonstration records only.',
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-CA">
      <body>{children}</body>
    </html>
  )
}
