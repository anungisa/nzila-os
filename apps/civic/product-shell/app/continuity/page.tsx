import { withProtectedPage } from '@/lib/protected-page'
import { getCivicSageRuntime, listDecisions } from '@/lib/sage-runtime'
import { CIVIC_SHELL_INSTITUTION_ID, CIVIC_SHELL_NOW } from '@/lib/constants'

export default async function ContinuityPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/continuity', searchParams, ({ locale, messages, persona }) => {
    const historicAtApproval = getCivicSageRuntime().authority.evaluateHistoricalMandate(
      'SYN-MAN-P01-HIST',
      '2025-06-01T12:00:00Z',
    )
    const historicNow = getCivicSageRuntime().authority.evaluateHistoricalMandate(
      'SYN-MAN-P01-HIST',
      CIVIC_SHELL_NOW,
    )
    const current = getCivicSageRuntime().authority.evaluateHistoricalMandate(
      'SYN-MAN-P01-CUR',
      CIVIC_SHELL_NOW,
    )
    const decisions = listDecisions()
    return (
      <>
        <h1>{messages.continuityTitle}</h1>
        <p>{messages.continuityLead}</p>
        <section className="panel">
          <p>
            {persona.id === 'PERSONA-16'
              ? locale === 'fr-CA'
                ? persona.onboardingFr
                : persona.onboardingEn
              : messages.continuityLead}
          </p>
          <p>
            Historic mandate SYN-MAN-P01-HIST valid at approval:{' '}
            {String(historicAtApproval.historicallyValid)} · status now {historicNow.currentStatus}
          </p>
          <p>
            Current mandate SYN-MAN-P01-CUR: {current.currentStatus}. Historic approval is not rewritten.
          </p>
          <p>
            Institution {CIVIC_SHELL_INSTITUTION_ID}. Prior confidential material is not silently inherited.
          </p>
        </section>
        <section className="panel">
          <h2>{messages.decisionsTitle}</h2>
          <ul>
            {decisions.map((decision) => (
              <li key={decision.decisionId}>
                {decision.title} · {decision.disposition}
              </li>
            ))}
          </ul>
        </section>
      </>
    )
  })
}
