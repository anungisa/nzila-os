/**
 * Field Operations — UnionEyes pilot operator summary.
 *
 * Calm, sparse, single-screen view of the pilot operator's cadence
 * obligations, current continuity posture, and onboarding pacing.
 *
 * Authority:
 *   docs/nzila-field-operations/operator-cadence-system.md
 *   docs/nzila-field-operations/pilot-execution-discipline.md
 */
import { getTranslations } from 'next-intl/server';
import {
  loadEnvironmentRegistry,
  loadPilotLedger,
} from '@/lib/rollout-governance';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const tx = await getTranslations({ locale, namespace: 'screens.fieldOperationsPage' });
  return {
    title: tx('metaTitle'),
    description: tx('metaDescription'),
  };
}

function fmt(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 19).replace('T', ' ');
}

export default async function FieldOperationsPage() {
  const tx = await getTranslations('screens.fieldOperationsPage');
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
        <h1 className="text-2xl font-semibold text-gray-900">{tx('fieldOperations')}</h1>
        <p className="mt-1 text-sm text-gray-500">{tx('pilotOperatorCadenceStabilizationFirstCalm')}</p>
      </header>

      <section className="rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('dailyLightCadence')}</h2>
        <p className="mt-3 text-sm text-gray-700">{tx('boundedTo15MinutesReviewPilot')}</p>
        <ul className="mt-3 list-disc pl-5 text-sm text-gray-700">
          <li>{tx('continuityPostureThisPage')}</li>
          <li>{tx('pilotGovernancePilotLegitimacyOnboardingReadiness')}</li>
        </ul>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('continuityPosture')}</h2>
        {stabilizingMinutesRemaining > 0 ? (
          <p className="mt-3 text-sm text-amber-700">{tx('stabilizingStabilizingminutesremainingMRemainingInWindow', { stabilizingMinutesRemaining, continuity_window_minutes: env.continuity_window_minutes })}</p>
        ) : (
          <p className="mt-3 text-sm text-gray-900">{tx('outsideStabilizationWindowDefaultPostureObserved')}</p>
        )}
        <p className="mt-2 text-xs text-gray-500">{tx('lastPilotPromotionFmt', { fmt: fmt(lastPromotion?.timestamp ?? null) })}
        </p>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('onboardingPacing')}</h2>
        <p className="mt-3 text-sm text-gray-500">{tx('phasePacedMinimumBoundedAccelerationRequires')}</p>
        <ul className="mt-3 list-disc pl-5 text-sm text-gray-700">
          <li>{tx('preOnboardingReview5Days')}</li>
          <li>{tx('operatorOrientation3Days')}</li>
          <li>{tx('shadowOperations5Days')}</li>
          <li>{tx('supervisedLiveOperations10Days')}</li>
        </ul>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('operatorPostureExpectations')}</h2>
        <ul className="mt-3 list-disc pl-5 text-sm text-gray-700">
          <li>{tx('operateCalmly')}</li>
          <li>{tx('deferToStabilization')}</li>
          <li>{tx('recordAttestationsPromptly')}</li>
          <li>{tx('escalateInterpretively')}</li>
          <li>{tx('avoidHeroics')}</li>
        </ul>
      </section>

      <p className="mt-10 text-xs text-gray-400">{tx('authorityDocsNzilaFieldOperationsOperator')}</p>
    </div>
  );
}
