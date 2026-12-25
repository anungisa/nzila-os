/**
 * Operational Proving — UnionEyes pilot summary.
 *
 * Pilot-focused proving summary. Calm, single-screen, locale-aware.
 *
 * Authority:
 *   docs/nzila-operational-proving/master-operational-proving-index.md
 *   docs/nzila-operational-proving/live-pilot-operations-proving.md
 */
import { getTranslations } from 'next-intl/server';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { loadPilotLedger } from '@/lib/rollout-governance';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const tx = await getTranslations({ locale, namespace: 'screens.operationalProvingPage' });
  return {
    title: tx('metaTitle'),
    description: tx('metaDescription'),
  };
}

interface ProvingManifest {
  release_under_proving?: string;
  recorded?: string;
  traversal?: { edges?: Array<{ from: string; to: string; attestation_id: string }> };
  refusals?: { scenarios?: Array<{ name: string; actual: string }> };
  rollback?: { tier?: string; attestation_id?: string };
  restoration?: { tier?: string; attestation_id?: string };
}

const REPO_ROOT_CANDIDATES = [
  path.resolve(process.cwd(), '..', '..'),
  path.resolve(process.cwd(), '..'),
  process.cwd(),
];

async function resolveRepoRoot(): Promise<string> {
  for (const candidate of REPO_ROOT_CANDIDATES) {
    try {
      await fs.access(
        path.join(candidate, 'governance', 'rollout', 'environments.json'),
      );
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error('UE proving: cannot locate repo root from ' + process.cwd());
}

async function readManifest(): Promise<ProvingManifest | null> {
  try {
    const root = await resolveRepoRoot();
    const raw = await fs.readFile(
      path.join(
        root,
        'proof-artifacts',
        'operational-proving',
        'proving-manifest.json',
      ),
      'utf8',
    );
    return JSON.parse(raw) as ProvingManifest;
  } catch {
    return null;
  }
}

function fmt(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 19).replace('T', ' ');
}

export default async function OperationalProvingPage() {
  const tx = await getTranslations('screens.operationalProvingPage');
  const [manifest, ledger] = await Promise.all([
    readManifest(),
    loadPilotLedger(3),
  ]);

  const pilotPromotion =
    manifest?.traversal?.edges?.find((e) => e.to === 'pilot') ?? null;
  const rollback = manifest?.rollback;
  const restoration = manifest?.restoration;
  const refusals = manifest?.refusals?.scenarios ?? [];
  const refusedCount = refusals.filter((s) => s.actual === 'REFUSED').length;
  const lastPilotPromotion = ledger.promotions[0] ?? null;

  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold text-gray-900">{tx('operationalProvingPilot')}</h1>
        <p className="mt-1 text-sm text-gray-500">{tx('pilotFocusedProvingSummaryCalmAuthority')}</p>
      </header>

      <section className="rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('pilotTierPosture')}</h2>
        <p className="mt-3 text-sm text-gray-700">{tx('releaseUnderProving')}{' '}
          <span className="font-mono text-xs">
            {manifest?.release_under_proving ?? '—'}
          </span>{tx('pilotPromotionAttestation')}{' '}
          <span className="font-mono text-xs">
            {pilotPromotion?.attestation_id?.slice(0, 8) ?? '—'}
          </span>{tx('lastPilotPromotionAtFmt', { fmt: fmt(lastPilotPromotion?.timestamp ?? null) })}</p>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('rollbackRestoration')}</h2>
        <p className="mt-3 text-sm text-gray-700">{tx('rollback')}{' '}
          <span className="font-mono text-xs">
            {rollback?.attestation_id?.slice(0, 8) ?? '—'}
          </span>{' '}{tx('onTierTierRestoration', { tier: rollback?.tier ?? '—' })}{' '}
          <span className="font-mono text-xs">
            {restoration?.attestation_id?.slice(0, 8) ?? '—'}
          </span>{' '}{tx('onTierTier', { tier: restoration?.tier ?? '—' })}</p>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('refusalPosture')}</h2>
        <p className="mt-3 text-sm text-gray-700">
          {tx('refusedcountOfCountExpectedRefusalScenarios', { refusedCount, count: refusals.length })}</p>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('pilotLedgerWindow')}</h2>
        <p className="mt-3 text-sm text-gray-700">
          {tx('countPilotPromotionAttestationSIn', { count: ledger.promotions.length, count2: ledger.rollbacks.length })}</p>
      </section>

      <p className="mt-10 text-xs text-gray-500">{tx('authorityDocsNzilaOperationalProvingMaster')}</p>
    </div>
  );
}
