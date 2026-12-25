/**
 * Pilot Governance — UnionEyes operational surface.
 *
 * Institutionally governable, not beta-software administration.
 *
 * Authority:
 *   docs/nzila-rollout-governance/pilot-governance-system.md
 *   docs/nzila-rollout-governance/master-rollout-governance-index.md
 */
import { getTranslations } from 'next-intl/server';
import {
  loadEnvironmentRegistry,
  loadPilotLedger,
} from '@/lib/rollout-governance';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const tx = await getTranslations({ locale, namespace: 'screens.pilotGovernancePage' });
  return {
    title: tx('metaTitle'),
    description: tx('metaDescription'),
  };
}

export default async function PilotGovernancePage() {
  const tx = await getTranslations('screens.pilotGovernancePage');
  const [registry, ledger] = await Promise.all([
    loadEnvironmentRegistry(),
    loadPilotLedger(3),
  ]);
  const env = registry.environments.pilot;
  const lastPromotion = ledger.promotions[0] ?? null;
  const lastRollback = ledger.rollbacks[0] ?? null;
  const referenceTimestamp = lastRollback?.timestamp ?? lastPromotion?.timestamp ?? null;

  let stabilizingMinutesRemaining = 0;
  if (lastPromotion && env.continuity_window_minutes > 0) {
    const remainingMs =
      Date.parse(lastPromotion.timestamp) +
      env.continuity_window_minutes * 60_000 -
      Date.parse(referenceTimestamp ?? lastPromotion.timestamp);
    if (remainingMs > 0)
      stabilizingMinutesRemaining = Math.ceil(remainingMs / 60_000);
  }

  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold text-gray-900">{tx('pilotGovernance')}</h1>
        <p className="mt-1 text-sm text-gray-500">{tx('liveInstitutionalPilotPostureReviewedJointly')}</p>
      </header>

      <section className="rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('environmentIdentity')}</h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
          <div>
            <dt className="text-xs text-gray-500">{tx('topology')}</dt>
            <dd className="mt-1 font-mono text-xs text-gray-900">
              {env.topology}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-gray-500">{tx('secretTopology')}</dt>
            <dd className="mt-1 font-mono text-xs text-gray-900">
              {env.secret_topology}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-gray-500">{tx('operatorReview')}</dt>
            <dd className="mt-1 text-gray-900">{env.operator_review}</dd>
          </div>
          <div>
            <dt className="text-xs text-gray-500">{tx('rollbackPolicy')}</dt>
            <dd className="mt-1 text-gray-900">{env.rollback_policy}</dd>
          </div>
        </dl>
      </section>

      <section className="mt-6 grid gap-6 md:grid-cols-2">
        <div className="rounded-lg border border-gray-200 bg-white p-6">
          <h2 className="text-base font-medium text-gray-900">{tx('pilotLegitimacy')}</h2>
          {lastPromotion ? (
            <div className="mt-3 text-sm">
              <p className="text-gray-900">{tx('lastPromotionTimestamp', { timestamp: lastPromotion.timestamp.slice(0, 19).replace('T', ' ') })}
              </p>
              <p className="mt-0.5 text-xs text-gray-500">{tx('release')}{' '}
                <span className="font-mono">
                  {lastPromotion.subject?.release_id ?? '—'}
                </span>{' '}{tx('reviewerActor', { actor: lastPromotion.actor })}
              </p>
            </div>
          ) : (
            <p className="mt-3 text-sm text-gray-500">{tx('noPromotionAttestationHasBeenRecorded')}</p>
          )}
        </div>
        <div className="rounded-lg border border-gray-200 bg-white p-6">
          <h2 className="text-base font-medium text-gray-900">{tx('continuityPosture')}</h2>
          {stabilizingMinutesRemaining > 0 ? (
            <p className="mt-3 text-sm text-amber-700">{tx('stabilizingStabilizingminutesremainingMRemainingInWindow', { stabilizingMinutesRemaining, continuity_window_minutes: env.continuity_window_minutes })}</p>
          ) : (
            <p className="mt-3 text-sm text-gray-900">{tx('outsideStabilizationWindowWindowContinuityWindow', { continuity_window_minutes: env.continuity_window_minutes })}</p>
          )}
        </div>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('rollbackPosture')}</h2>
        {lastRollback ? (
          <p className="mt-3 text-sm text-gray-900">{tx('lastRollbackTimestampReviewerActor', { timestamp: lastRollback.timestamp.slice(0, 19).replace('T', ' '), actor: lastRollback.actor })}
          </p>
        ) : (
          <p className="mt-3 text-sm text-gray-500">{tx('noRollbackRecordedForThePilot')}</p>
        )}
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('onboardingReadiness')}</h2>
        <p className="mt-3 text-sm text-gray-500">{tx('onboardingGovernanceIsPacedForInstitutional')}</p>
        <ul className="mt-3 list-disc pl-5 text-sm text-gray-700">
          <li>{tx('preOnboardingReview5BusinessDays')}</li>
          <li>{tx('operatorOrientation3BusinessDays')}</li>
          <li>{tx('shadowOperations5BusinessDays')}</li>
          <li>{tx('supervisedLiveOperations10BusinessDays')}</li>
        </ul>
      </section>

      <p className="mt-10 text-xs text-gray-500">{tx('authorityDocsNzilaRolloutGovernancePilot')}</p>
    </div>
  );
}
