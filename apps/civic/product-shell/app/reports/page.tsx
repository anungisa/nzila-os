import { EmptyState } from '@/components/EmptyState'
import { withProtectedPage } from '@/lib/protected-page'
import { missingSpendLabel, tryExecutiveBrief } from '@/lib/sage-runtime'

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/reports', searchParams, ({ messages }) => {
    const brief = tryExecutiveBrief()
    return (
      <>
        <h1>{messages.reportsTitle}</h1>
        <p>{messages.reportsLead}</p>
        {'unavailable' in brief ? (
          <>
            <EmptyState message={messages.emptyReports} />
            <p className="muted">{brief.reason}</p>
            <p>
              Missing spend remains {missingSpendLabel()}. Variance is not a causal claim. The brief
              does not authorize.
            </p>
          </>
        ) : (
          <section className="panel">
            <p>Mandate: {brief.mandate}</p>
            <p>Resources: {brief.resources}</p>
            <p>Outcomes: {brief.outcomes}</p>
            <p>Contest: {brief.contest}</p>
            <p>Next decision: {brief.nextDecision}</p>
            <p>
              causalClaim={String(brief.causalClaim)} · briefAuthorizes={String(brief.briefAuthorizes)}
            </p>
          </section>
        )}
      </>
    )
  })
}
