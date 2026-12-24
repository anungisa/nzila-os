/**
 * Platform Admin — SAGE institutional contracts (K1–K8)
 *
 * Operator surface for authority/mandate, source attestation, interpretive
 * chain, decision adoption, accountability chain, CLEAR method view with no
 * score, institution configuration, export/exit, and canonical method status.
 * Fictional/synthetic records only. Existing evidence/review/export pages are
 * unchanged.
 */
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import {
  SAGE_CLEAR_PILLARS,
  SAGE_CLEAR_PILLAR_QUESTIONS,
  SAGE_CLEAR_RUBRIC_DIMENSIONS,
} from '@nzila/sage-core'
import { getPageOrgContext } from '../../../../lib/page-org-context'
import { ForbiddenPanel, OrgPickerPanel } from '../../../../lib/org-page-fallbacks'
import { canWrite } from '../../../../lib/org-scope-guard'
import { getSageWorkspaceForScope } from '../../../../lib/sage/workspace-service'
import { getInstitutionalOverviewForScope } from '../../../../lib/sage/institutional-service'
import { InstitutionalActions } from '../../components/institutional/institutional-actions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'SAGE Institutional Contracts | Platform Admin',
}

function RecordList({
  empty,
  items,
}: {
  empty: string
  items: Array<{ id: string; label: string }>
}) {
  if (items.length === 0) return <p className="text-sm text-gray-400">{empty}</p>
  return (
    <ul className="space-y-1 text-sm text-gray-700">
      {items.map((item) => (
        <li key={item.id}>
          <span className="font-mono text-xs text-gray-500">{item.id}</span> — {item.label}
        </li>
      ))}
    </ul>
  )
}

export default async function SageInstitutionalPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<{ orgId?: string }>
}) {
  const [{ workspaceId }, sp, t] = await Promise.all([
    params,
    searchParams,
    getTranslations('sageInstitutional'),
  ])
  const result = await getPageOrgContext(sp)

  if (result.status === 'unauthenticated') redirect('/sign-in')
  if (result.status === 'no-selection') {
    return (
      <OrgPickerPanel
        candidates={result.candidates}
        returnTo={`/sage/${workspaceId}/institutional`}
      />
    )
  }
  if (result.status === 'forbidden') {
    return <ForbiddenPanel orgId={result.orgId} />
  }

  // Pass the full trusted page context, including authenticationType.
  const scope = result.context
  const detail = await getSageWorkspaceForScope(scope, workspaceId)
  if (!detail) notFound()

  const overview = await getInstitutionalOverviewForScope(scope, workspaceId)
  if (!overview) notFound()

  return (
    <div className="space-y-8 p-6">
      <div>
        <Link href={`/sage/${workspaceId}`} className="text-sm text-gray-400 hover:text-gray-600">
          ← {detail.name}
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">{t('pageTitle')}</h1>
        <p className="mt-2 text-sm text-gray-600">{t('pageDescription')}</p>
        <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-amber-700">
          {t('fictionalBanner')}
        </p>
      </div>

      <section aria-labelledby="k1-heading" className="space-y-3">
        <h2 id="k1-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.authority')}
        </h2>
        <p className="text-sm text-gray-600">{t('authorityHelp')}</p>
        <RecordList
          empty={t('empty.actors')}
          items={overview.actors.map((actor) => ({
            id: actor.principalId,
            label: `${actor.actorKind} · ${actor.institutionPositionId} · ${
              actor.authenticated ? t('actor.sessionBound') : t('actor.unauthenticatedRecord')
            }`,
          }))}
        />
        <RecordList
          empty={t('empty.mandates')}
          items={overview.mandates.map((mandate) => ({
            id: mandate.id,
            label: `${mandate.principalId} · ${mandate.mandateKind} · ${mandate.issuer}${
              mandate.revokedAt ? ` · ${t('mandate.revoked')} ${mandate.revokedAt}` : ''
            }`,
          }))}
        />
      </section>

      <section aria-labelledby="k2-heading" className="space-y-3">
        <h2 id="k2-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.sources')}
        </h2>
        <RecordList
          empty={t('empty.sources')}
          items={overview.sources.map((source) => ({
            id: source.sourceId,
            label: `${source.attestationStatus} · ${source.authorityClass} · ${source.sourceOwner || t('missingNarrative')} · ${source.systemOfRecord || t('missingNarrative')}`,
          }))}
        />
        <RecordList
          empty={t('empty.conflicts')}
          items={overview.sourceConflicts.map((conflict) => ({
            id: conflict.claimKey,
            label: `${conflict.sourceIds.join(', ')} · ${t('conflictOpen')}`,
          }))}
        />
      </section>

      <section aria-labelledby="k3-heading" className="space-y-3">
        <h2 id="k3-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.interpretations')}
        </h2>
        <RecordList
          empty={t('empty.claims')}
          items={overview.claims.map((claim) => ({
            id: claim.claimId,
            label: `${claim.assertionKind} · ${claim.disposition} · ${claim.statement}`,
          }))}
        />
      </section>

      <section aria-labelledby="k4-heading" className="space-y-3">
        <h2 id="k4-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.decisions')}
        </h2>
        <RecordList
          empty={t('empty.decisions')}
          items={overview.decisions.map((decision) => ({
            id: decision.decisionId,
            label: `${decision.disposition} · ${decision.title}`,
          }))}
        />
      </section>

      <section aria-labelledby="k5-heading" className="space-y-3">
        <h2 id="k5-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.accountability')}
        </h2>
        <RecordList
          empty={t('empty.chains')}
          items={overview.chains.map((chain) => ({
            id: chain.chainId,
            label: `${chain.ownerId} · ${chain.mandateRef} · ${chain.deliverableIds.length} ${t('deliverables')} · ${
              chain.closeoutEvidence ? t('chain.closed') : t('chain.open')
            }`,
          }))}
        />
      </section>

      <section aria-labelledby="clear-heading" className="space-y-3">
        <h2 id="clear-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.clear')}
        </h2>
        <p className="text-sm text-gray-600">{t('noScore')}</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
          {SAGE_CLEAR_PILLARS.map((pillar) => (
            <li key={pillar}>
              {pillar}: {SAGE_CLEAR_PILLAR_QUESTIONS[pillar]}
            </li>
          ))}
        </ul>
        <RecordList
          empty={t('empty.questions')}
          items={overview.questions.map((question) => ({
            id: question.questionId,
            label: `tier ${question.tier} · v${question.version} · ${question.institutionalQuestion} · ${question.pillarFindings.length} ${t('pillarFindings')} · ${
              question.finalized ? t('clear.finalized') : t('clear.open')
            }`,
          }))}
        />
      </section>

      <section aria-labelledby="k6-heading" className="space-y-3">
        <h2 id="k6-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.configuration')}
        </h2>
        {overview.configuration ? (
          <p className="text-sm text-gray-700">
            {overview.configuration.profileFamily} · v{overview.configuration.version} ·{' '}
            {overview.configuration.officialLanguageRequirements}
          </p>
        ) : (
          <p className="text-sm text-gray-400">{t('empty.configuration')}</p>
        )}
      </section>

      <section aria-labelledby="k7-heading" className="space-y-3">
        <h2 id="k7-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.exit')}
        </h2>
        <p className="text-sm text-gray-700">
          {overview.consent?.consented
            ? t('consent.active')
            : overview.consent?.withdrawnAt
              ? t('consent.withdrawn')
              : t('consent.absent')}
        </p>
        <RecordList
          empty={t('empty.exitPackages')}
          items={overview.exitPackages.map((artifact) => ({
            id: artifact.manifest.packageDigest,
            label: artifact.readableSummaryEnCa,
          }))}
        />
        <RecordList
          empty={t('empty.recipientGrants')}
          items={overview.recipientGrants.map((grant) => ({
            id: grant.grantId,
            label: `${grant.recipientId} · ${grant.purpose}${
              grant.revokedAt ? ` · ${t('grant.revoked')} ${grant.revokedAt}` : ''
            }`,
          }))}
        />
        <RecordList
          empty={t('empty.sourceRestrictions')}
          items={overview.sourceRestrictions.map((restriction) => ({
            id: restriction.sourceId,
            label: restriction.status,
          }))}
        />
      </section>

      <section aria-labelledby="k8-heading" className="space-y-3">
        <h2 id="k8-heading" className="text-lg font-semibold text-gray-900">
          {t('sections.method')}
        </h2>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm text-gray-700">
          <div>
            <dt className="text-xs uppercase text-gray-400">{t('method.ociVersion')}</dt>
            <dd>{overview.method.ociMethodVersion}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-gray-400">{t('method.clearScore')}</dt>
            <dd>{t('method.noScore')}</dd>
          </div>
        </dl>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-700">
          {overview.method.phases.map((phase) => (
            <li key={phase.id}>
              {phase.ordinal}. {phase.name}
            </li>
          ))}
        </ol>
      </section>

      {canWrite(scope.orgRole) ? (
        <section aria-labelledby="actions-heading" className="space-y-3">
          <h2 id="actions-heading" className="text-lg font-semibold text-gray-900">
            {t('sections.actions')}
          </h2>
          <InstitutionalActions
            orgId={scope.orgId}
            workspaceId={workspaceId}
            principalId={overview.principalId}
            clearPillars={SAGE_CLEAR_PILLARS}
            clearRubricDimensions={SAGE_CLEAR_RUBRIC_DIMENSIONS}
          />
        </section>
      ) : null}
    </div>
  )
}
