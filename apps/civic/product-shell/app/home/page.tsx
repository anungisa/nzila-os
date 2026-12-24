import Link from 'next/link'
import { withProtectedPage } from '@/lib/protected-page'
import { evaluateConsequentialAction, requireMandate } from '@/lib/permissions'
import { mandatesFor, methodContract } from '@/lib/sage-runtime'

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/home', searchParams, ({ locale, messages, persona }) => {
    const mandate = requireMandate(persona)
    const ratify = evaluateConsequentialAction(persona, 'ratify')
    const method = methodContract()
    const focus = locale === 'fr-CA' ? persona.homeFocusFr : persona.homeFocusEn
    const cannot = locale === 'fr-CA' ? persona.cannotFr : persona.cannotEn
    return (
      <>
        <h1>
          {messages.home}: {messages.personas[persona.id]}
        </h1>
        <section className="panel">
          <p>{focus}</p>
          <p>
            <strong>{messages.cannot}:</strong> {cannot}
          </p>
          <p>
            <strong>{messages.mandate}:</strong>{' '}
            {mandate.allowed
              ? mandatesFor(persona)
                  .map((item) => item.id)
                  .join(', ')
              : messages.noMandate}
          </p>
          {!mandate.allowed ? <p className="deny">{messages.missingMandate}</p> : null}
          {!ratify.allowed ? (
            <p className="warn">
              {messages.actions.adopt}: {messages.permissionDenied}. {ratify.message}
            </p>
          ) : (
            <p>
              {messages.actions.adopt}: {messages.available}
            </p>
          )}
          <p>
            {messages.noClearScore}. OCI {method.ociMethodVersion}. clearAddsScore=
            {String(method.clearAddsScore)}.
          </p>
        </section>
        <p>
          <Link className="button" href={persona.primaryHref}>
            {messages.enterWorkspace}
          </Link>
        </p>
      </>
    )
  })
}
