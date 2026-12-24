import { PermissionDenied } from '@/components/PermissionDenied'
import { evaluateConsequentialAction } from '@/lib/permissions'
import { withProtectedPage } from '@/lib/protected-page'
import { listDecisions } from '@/lib/sage-runtime'

export default async function DecisionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  const { id } = await params
  return withProtectedPage(`/decisions/${id}`, searchParams, ({ messages, persona }) => {
    const decision = listDecisions().find((item) => item.decisionId === id)
    if (!decision) {
      return <PermissionDenied title={messages.permissionDenied} message={messages.emptyDecisions} />
    }
    const adopt = evaluateConsequentialAction(persona, 'adopt')
    return (
      <>
        <h1>{decision.title}</h1>
        <section className="panel">
          <p>{decision.body}</p>
          <p>
            {decision.disposition} · hash {decision.documentHash}
          </p>
          <p>Author: {decision.authorId}</p>
          {!adopt.allowed ? (
            <p className="deny">
              {messages.actions.adopt}: {messages.permissionDenied}. {adopt.message}
            </p>
          ) : (
            <p>
              {messages.actions.adopt}: {messages.pending}. {messages.humanOwnsConclusion}
            </p>
          )}
          <ol>
            {decision.eventLog.map((event) => (
              <li key={`${event.at}-${event.event}`}>
                {event.at} · {event.event} · {event.note}
              </li>
            ))}
          </ol>
        </section>
      </>
    )
  })
}
