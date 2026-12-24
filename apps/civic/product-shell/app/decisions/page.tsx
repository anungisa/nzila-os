import Link from 'next/link'
import { EmptyState } from '@/components/EmptyState'
import { evaluateConsequentialAction } from '@/lib/permissions'
import { withProtectedPage } from '@/lib/protected-page'
import { listDecisions } from '@/lib/sage-runtime'

export default async function DecisionsPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/decisions', searchParams, ({ messages, persona }) => {
    const decisions = listDecisions()
    const adopt = evaluateConsequentialAction(persona, 'adopt')
    return (
      <>
        <h1>{messages.decisionsTitle}</h1>
        <p>{messages.decisionsLead}</p>
        {!adopt.allowed ? (
          <p className="deny" role="status">
            {messages.actions.adopt}: {messages.permissionDenied}. {adopt.message}
          </p>
        ) : (
          <p>
            {messages.actions.adopt}: {messages.available}
          </p>
        )}
        {decisions.length === 0 ? (
          <EmptyState message={messages.emptyDecisions} />
        ) : (
          <ul className="stack">
            {decisions.map((decision) => (
              <li key={decision.decisionId} className="panel">
                <Link href={`/decisions/${decision.decisionId}`}>{decision.title}</Link>
                <p className="muted">
                  {decision.disposition} · authoritative={String(decision.authoritative)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </>
    )
  })
}
