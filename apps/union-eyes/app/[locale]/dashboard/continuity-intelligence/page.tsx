import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api-auth-guard';
import { ContinuityIntelligenceCockpit } from '@/components/knowledge-transfer/continuity-intelligence-cockpit';
import { RuntimeHydrationFooter } from '@/components/runtime-hydration';
import { CONTINUITY_INTELLIGENCE_FOUNDATIONS_VERSION } from '@nzila/organizational-governance-graph';
import { titled } from '@/lib/page-title';

export const generateMetadata = titled('continuityIntelligence');

export const dynamic = 'force-dynamic';

export default async function ContinuityIntelligencePage() {
  const user = await requireUser();
  if (!user) {
    redirect('/sign-in');
  }

  return (
    <>
      <ContinuityIntelligenceCockpit />
      <RuntimeHydrationFooter
        surface="Continuity Intelligence"
        provenance={{
          sourceAdapter: 'institutional-governance-graph/adapters/topology-source-adapter',
          substrateVersion: CONTINUITY_INTELLIGENCE_FOUNDATIONS_VERSION,
          contractVersion: 'igg.continuity.v1',
        }}
        continuity={{}}
        chronology={{}}
        topology={{}}
        explainability={{
          visibilityRationale:
            'Projected from the institutional continuity layer (governance/continuity.ts) after protected-semantics redaction. Continuity signals are presented as stewardship context — not as governance recommendations, scores, or predictions.',
          reviewPosture: 'assistive · human-reviewed · review-required',
        }}
      />
    </>
  );
}
