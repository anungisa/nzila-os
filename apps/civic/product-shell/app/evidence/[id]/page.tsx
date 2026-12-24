import { PermissionDenied } from '@/components/PermissionDenied'
import { refuseUnclassified, visibleSources } from '@/lib/permissions'
import { withProtectedPage } from '@/lib/protected-page'
import { listSources } from '@/lib/sage-runtime'

export default async function EvidenceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  const { id } = await params
  return withProtectedPage(`/evidence/${id}`, searchParams, ({ messages, persona }) => {
    const source = listSources().find((item) => item.sourceId === id)
    if (!source) {
      return <PermissionDenied title={messages.permissionDenied} message={messages.emptyEvidence} />
    }
    const classification = refuseUnclassified(source.sensitivity)
    if (!classification.allowed) {
      return (
        <PermissionDenied title={messages.permissionDenied} message={messages.missingClassification} />
      )
    }
    const { visible } = visibleSources(persona, [source])
    if (!visible.length) {
      return (
        <PermissionDenied title={messages.permissionDenied} message={messages.restrictedWithheld} />
      )
    }
    return (
      <>
        <h1>{source.sourceId}</h1>
        <section className="panel">
          <p>
            <strong>{messages.provenance}:</strong> {source.sourceLocator}
          </p>
          <p>System of record: {source.systemOfRecord}</p>
          <p>Owner: {source.sourceOwner}</p>
          <p>
            {messages.classification}: {source.sensitivity}
          </p>
          <p>Authority class: {source.authorityClass}</p>
          <p>Digest: {source.contentDigest ?? 'reference only; content not copied'}</p>
          <p>{source.statement}</p>
          <ol>
            {source.custodyTrail.map((event) => (
              <li key={`${event.at}-${event.action}`}>
                {event.at} · {event.action} · {event.note}
              </li>
            ))}
          </ol>
        </section>
      </>
    )
  })
}
