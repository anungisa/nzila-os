import Link from 'next/link'
import type { CivicMessages } from '@/lib/messages'
import { CIVIC_NAV_ITEMS } from '@/lib/navigation'
import type { CivicPersona } from '@/lib/personas'
import type { CivicShellLocale } from '@/lib/constants'

export function AppChrome({
  locale,
  messages,
  persona,
  currentPath,
  children,
}: {
  locale: CivicShellLocale
  messages: CivicMessages
  persona: CivicPersona | null
  currentPath: string
  children: React.ReactNode
}) {
  return (
    <>
      <a className="skip-link" href="#main">
        {messages.skipToContent}
      </a>
      <div className="banner" role="status">
        {messages.fictionalBanner} {messages.goLive}
      </div>
      <header className="shell-header">
        <div>
          <div className="brand">{messages.productName}</div>
          <div className="muted">
            {persona
              ? `${messages.personas[persona.id]} · ${persona.operatorId}`
              : messages.choosePersona}
          </div>
        </div>
        <form action="/session" method="post">
          <input type="hidden" name="intent" value="locale" />
          <label>
            {messages.language}{' '}
            <select name="locale" defaultValue={locale} aria-label={messages.language}>
              <option value="en-CA">English (Canada)</option>
              <option value="fr-CA">Français (Canada)</option>
            </select>
          </label>{' '}
          <button type="submit">{messages.language}</button>
        </form>
      </header>
      {persona ? (
        <nav className="shell-main nav" aria-label={messages.productName}>
          <Link href="/home" aria-current={currentPath === '/home' ? 'page' : undefined}>
            {messages.home}
          </Link>
          {CIVIC_NAV_ITEMS.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              aria-current={currentPath.startsWith(item.href) ? 'page' : undefined}
            >
              {messages.nav[item.id]}
            </Link>
          ))}
        </nav>
      ) : null}
      <main id="main" className="shell-main" tabIndex={-1}>
        {children}
      </main>
      <footer className="shell-footer muted">
        <p>{messages.fictionalBanner}</p>
      </footer>
    </>
  )
}
