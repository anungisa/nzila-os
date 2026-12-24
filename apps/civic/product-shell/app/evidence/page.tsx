import Link from 'next/link'
import { EmptyState } from '@/components/EmptyState'
import { UNCLASSIFIED_INTAKE } from '@/lib/classification'
import { refuseUnclassified, visibleSources } from '@/lib/permissions'
import { withProtectedPage } from '@/lib/protected-page'
import { listSources } from '@/lib/sage-runtime'

export default async function EvidencePage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/evidence', searchParams, ({ messages, persona }) => {
    const { visible, withheld } = visibleSources(persona, listSources())
    const unclassified = refuseUnclassified(UNCLASSIFIED_INTAKE.sensitivity)
    return (
      <>
        <h1>{messages.evidenceTitle}</h1>
        <p>{messages.evidenceLead}</p>
        {!unclassified.allowed ? (
          <p className="deny" role="status">
            {messages.unclassifiedRefused} ({UNCLASSIFIED_INTAKE.intakeId})
          </p>
        ) : null}
        {withheld.length ? <p className="warn">{messages.restrictedWithheld}</p> : null}
        {visible.length === 0 ? (
          <EmptyState message={messages.emptyEvidence} />
        ) : (
          <ul className="stack">
            {visible.map((source) => (
              <li key={source.sourceId} className="panel">
                <Link href={`/evidence/${source.sourceId}`}>{source.sourceId}</Link>
                <p>{source.statement ?? source.sourceLocator}</p>
                <p className="muted">
                  {messages.classification}: {source.sensitivity} · {source.attestationStatus} ·{' '}
                  {source.availabilityStatus}
                </p>
              </li>
            ))}
          </ul>
        )}
      </>
    )
  })
}
