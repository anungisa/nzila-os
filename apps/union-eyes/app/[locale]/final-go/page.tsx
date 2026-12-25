/**
 * Final GO — UnionEyes pilot summary.
 *
 * Pilot-focused single-screen GO posture for the pilot operator.
 *
 * Authority: docs/nzila-finalization/master-finalization-index.md
 */
import { getTranslations } from 'next-intl/server';
import { codeKey } from '@/lib/client/code-labels';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const tx = await getTranslations({ locale, namespace: 'screens.finalGoPage' });
  return {
    title: tx('metaTitle'),
    description: tx('metaDescription'),
  };
}

interface Cert {
  tier: string;
  verdict: string;
  release_under_certification: string;
  areas: { area: string; state: string }[];
  anchors?: Record<string, string>;
}

const STATE_KEYS: Record<string, string> = { PROVEN: 'stateProven', 'N/A': 'stateNotApplicable' };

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
  throw new Error('UE final-go: cannot locate repo root from ' + process.cwd());
}

async function readJson<T>(p: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8')) as T;
  } catch {
    return null;
  }
}

export default async function FinalGoPilotPage() {
  const tx = await getTranslations('screens.finalGoPage');
  const root = await resolveRepoRoot();
  const certPath = path.join(
    root,
    'proof-artifacts',
    'finalization',
    'certifications',
    'pilot.json',
  );
  const cert = await readJson<Cert>(certPath);
  const proven = cert?.areas.filter((a) => a.state === 'PROVEN').length ?? 0;
  const na = cert?.areas.filter((a) => a.state === 'N/A').length ?? 0;

  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold text-gray-900">{tx('finalGoPilot')}</h1>
        <p className="mt-1 text-sm text-gray-500">{tx('pilotFocusedCertificationViewCalmAuthority')}</p>
      </header>

      <section className="rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('pilotTierVerdict')}</h2>
        <p className="mt-3 text-sm text-gray-700">{tx('verdict')}{' '}
          <span className="font-medium">{cert?.verdict ?? '—'}</span>{tx('release')}{' '}
          <span className="font-mono text-xs">
            {cert?.release_under_certification ?? '—'}
          </span>{tx('coverageProvenProvenNaNA', { proven, na })}</p>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('anchors')}</h2>
        <ul className="mt-3 space-y-1 text-sm text-gray-700">
          {cert && cert.anchors
            ? Object.entries(cert.anchors).map(([name, id]) => (
                <li key={name}>
                  <span className="text-gray-500">{name}:</span>{' '}
                  <span className="font-mono text-xs">
                    {String(id).slice(0, 8)}
                  </span>
                </li>
              ))
            : null}
        </ul>
      </section>

      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-6">
        <h2 className="text-base font-medium text-gray-900">{tx('areas')}</h2>
        <ul className="mt-3 space-y-1 text-sm text-gray-700">
          {cert?.areas.map((a) => (
            <li key={a.area}>
              <span className="text-gray-500">{tx.has(`areaNames.${codeKey(a.area)}`) ? tx(`areaNames.${codeKey(a.area)}`) : a.area}:</span>{' '}
              <span className="font-medium">{STATE_KEYS[a.state] ? tx(STATE_KEYS[a.state]) : a.state}</span>
            </li>
          ))}
        </ul>
      </section>

      <p className="mt-10 text-xs text-gray-500">{tx('authorityDocsNzilaFinalizationMasterFinalization')}</p>
    </div>
  );
}
