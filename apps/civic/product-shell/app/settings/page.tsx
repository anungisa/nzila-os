import Link from 'next/link'
import { evaluateConsequentialAction } from '@/lib/permissions'
import { withProtectedPage } from '@/lib/protected-page'
import { methodContract } from '@/lib/sage-runtime'

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/settings', searchParams, ({ messages, persona }) => {
    const ratify = evaluateConsequentialAction(persona, 'ratify')
    const method = methodContract()
    return (
      <>
        <h1>{messages.settingsTitle}</h1>
        <p>{messages.settingsLead}</p>
        <section className="panel">
          <p>
            {messages.personas[persona.id]} · {persona.operatorId}
          </p>
          {!ratify.allowed ? (
            <p className="deny">
              {messages.actions.adopt}: {messages.permissionDenied}
            </p>
          ) : null}
          <p>
            OCI {method.ociMethodVersion}. {messages.noClearScore}.
          </p>
          <p>
            <Link href="/settings/configuration">{messages.configuration}</Link>
            {' · '}
            <Link href="/settings/portability">{messages.portability}</Link>
          </p>
        </section>
      </>
    )
  })
}
