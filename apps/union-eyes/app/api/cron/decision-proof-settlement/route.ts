/**
 * Cron: seal committed platform decision envelopes whose post-commit settlement did not complete.
 * Cron-authenticated. A pending or reconciliation-required envelope makes the run visibly fail (non-2xx) so it is
 * monitored; already-sealed envelopes are kept.
 */
import { withApi } from '@/lib/api/framework';
import { jobResponse } from '@/lib/operations/job-result';
import { runDecisionProofSettlement } from '@/lib/audit/platform-decision-settlement-worker';
import { decisionProofRegistryEnabled } from '@/lib/audit/decision-proof-registry-mode';
import {
  decisionProofRegistryPresentForWorker, inventoryLegacyDecisionProofs, runRegisteredDecisionProofSettlement,
} from '@/lib/audit/decision-proof-registry-runtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const handler = withApi(
  {
    auth: { cron: true },
    openapi: { tags: ['Cron'], summary: 'Settle committed platform decision envelopes into the NAR ledger' },
  },
  async () => {
    const dual = decisionProofRegistryEnabled();
    const installed = await decisionProofRegistryPresentForWorker();
    if (dual && !installed) throw new Error('UE_DECISION_PROOF_REGISTRY_NOT_INSTALLED');
    const registry = installed ? await runRegisteredDecisionProofSettlement(dual) : null;
    const legacyInventory = dual ? await inventoryLegacyDecisionProofs() : null;
    const report = installed ? await runDecisionProofSettlement(new Date(), true) : await runDecisionProofSettlement();
    const registryNeedsAttention = registry && (registry.pending || registry.leaseLost || registry.quarantined || registry.backlog.quarantined);
    return jobResponse({
      job: 'decision-proof-settlement',
      attempted: report.candidates - report.alreadySettled - report.deferred,
      succeeded: report.recorded,
      failures: [
        ...report.pending.map((p) => ({ scope: `decision:${p.decisionId}`, reason: 'settlement pending (ledger or storage unavailable)' })),
        ...report.reconciliation.map((r) => ({ scope: `decision:${r.decisionId ?? 'unknown'}`, reason: `reconciliation required: ${r.reason}` })),
        ...(registryNeedsAttention ? [{ scope: 'decision-proof-registry', reason: 'registered obligations require retry or reconciliation' }] : []),
      ],
      details: { skipped: report.skipped, candidates: report.candidates, alreadySettled: report.alreadySettled, deferred: report.deferred,
        ...(registry ? { registry } : {}), ...(legacyInventory ? { legacyInventory } : {}) },
    });
  },
);

export const POST = handler;
