import { FICTIONAL_K6_CIVIC_SERVICES_PROFILE, SAGE_CONSTITUTIONAL_INVARIANTS } from '@nzila/sage-core'
import { withProtectedPage } from '@/lib/protected-page'
import { getCivicSageRuntime } from '@/lib/sage-runtime'

export default async function ConfigurationPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/settings/configuration', searchParams, ({ messages }) => {
    const preview = getCivicSageRuntime().configuration.preview(FICTIONAL_K6_CIVIC_SERVICES_PROFILE)
    return (
      <>
        <h1>{messages.configuration}</h1>
        <p>{messages.settingsLead}</p>
        <section className="panel">
          <p>{preview.organizationBoundary}</p>
          <p>
            {preview.profileFamily} · {preview.officialLanguageRequirements} · version {preview.version}
          </p>
          <p>
            clearAddsScore={String(preview.invariants.clearAddsScore)} · humanAdoptionRequired=
            {String(SAGE_CONSTITUTIONAL_INVARIANTS.humanAdoptionRequired)}
          </p>
          <p>Retention of adopted records: {preview.retentionRules.retainAdoptedRecordsDays} days</p>
        </section>
      </>
    )
  })
}
