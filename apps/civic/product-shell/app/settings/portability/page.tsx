import { EmptyState } from '@/components/EmptyState'
import { withProtectedPage } from '@/lib/protected-page'
import { previewExitPackage } from '@/lib/sage-runtime'

export default async function PortabilityPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/settings/portability', searchParams, ({ locale, messages }) => {
    const exitPackage = previewExitPackage()
    return (
      <>
        <h1>{messages.portability}</h1>
        <p>{messages.settingsLead}</p>
        {'unavailable' in exitPackage ? (
          <>
            <EmptyState message={messages.empty} />
            <p className="muted">{exitPackage.reason}</p>
          </>
        ) : (
          <section className="panel">
            <p>
              {locale === 'fr-CA'
                ? exitPackage.readableSummaryFrCa
                : exitPackage.readableSummaryEnCa}
            </p>
            <p>
              vendorRuntimeRequired={String(exitPackage.vendorRuntimeRequired)} ·
              institutionMayRetainWithoutVendor=
              {String(exitPackage.institutionMayRetainWithoutVendor)}
            </p>
            <p>Digest: {exitPackage.manifest.packageDigest}</p>
          </section>
        )}
      </>
    )
  })
}
