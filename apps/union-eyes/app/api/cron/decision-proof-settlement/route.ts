/** Cron-authenticated worker: only committed producer obligations may enter signing.
 * Historical discovery verifies existing receipts without enrollment or signing. The prospective
 * durable census is opt-in; its retained failures remain visible until governed reconciliation.
 * A successful invocation is scoped execution evidence, never integrated Step 2 acceptance.
 */
import { withApi } from '@/lib/api/framework';
import { jobResponse } from '@/lib/operations/job-result';
import { runDecisionProofSettlement } from '@/lib/audit/platform-decision-settlement-worker';
import { decisionProofRegistryEnabled, historicalProofCensusEnabled, proofRecoveryEnabled } from '@/lib/audit/decision-proof-registry-mode';
import {
  decisionProofRegistryPresentForWorker, inventoryLegacyDecisionProofs, runRegisteredDecisionProofSettlement, runDurableHistoricalDecisionProofCensus, runGovernedDecisionProofRecovery,
} from '@/lib/audit/decision-proof-registry-runtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const handler = withApi(
  {
    auth: { cron: true },
    openapi: { tags: ['Cron'], summary: 'Settle authorized registered proofs and reconcile historical evidence' },
  },
  async () => {
    const dual = decisionProofRegistryEnabled();
    const durableHistorical = historicalProofCensusEnabled();
    const recoveryEnabled = proofRecoveryEnabled();
    const installed = await decisionProofRegistryPresentForWorker();
    if (dual && !installed) throw new Error('UE_DECISION_PROOF_REGISTRY_NOT_INSTALLED');
    const registry = installed ? await runRegisteredDecisionProofSettlement(dual) : null;
    const recovery = recoveryEnabled ? await runGovernedDecisionProofRecovery() : null;
    const legacyInventory = dual ? await inventoryLegacyDecisionProofs() : null;
    const census = durableHistorical ? await runDurableHistoricalDecisionProofCensus() : null;
    const report = census ? { skipped: false, candidates: 0, alreadySettled: 0, deferred: 0, recorded: 0, pending: [], reconciliation: [] }
      : installed ? await runDecisionProofSettlement(new Date(), true) : await runDecisionProofSettlement();
    const registryNeedsAttention = registry && (registry.pending || registry.leaseLost || registry.quarantined || registry.backlog.quarantined);
    return jobResponse({
      job: 'decision-proof-settlement',
      attempted: report.candidates - report.alreadySettled - report.deferred + (census?.inspected ?? 0) + (registry?.attempted ?? 0) + (recovery?.attempted ?? 0),
      succeeded: report.recorded + (census?.verified ?? 0) + (registry?.settled ?? 0) + (recovery?.settled ?? 0),
      failures: [
        ...report.pending.map((p) => ({ scope: `decision:${p.decisionId}`, reason: 'settlement pending (ledger or storage unavailable)' })),
        ...report.reconciliation.map((r) => ({ scope: `decision:${r.decisionId ?? 'unknown'}`, reason: `reconciliation required: ${r.reason}` })),
        ...(registryNeedsAttention ? [{ scope: 'decision-proof-registry', reason: 'registered obligations require retry or reconciliation' }] : []),
        ...(recovery && (recovery.pending || recovery.quarantined || recovery.leaseLost || recovery.backlog.quarantined)
          ? [{ scope: 'decision-proof-recovery', reason: 'governed recovery requires retry or reconciliation' }] : []),
        ...(census && (census.skipped || census.leaseLost || census.retainedUnresolvedObservations !== '0')
          ? [{ scope: 'historical-proof-census', reason: 'historical verification incomplete or retained observations require governed reconciliation' }] : []),
      ],
      details: { skipped: report.skipped, candidates: report.candidates, alreadySettled: report.alreadySettled, deferred: report.deferred,
        ...(registry ? { registry } : {}), ...(legacyInventory ? { legacyInventory } : {}), ...(census ? { census } : {}), ...(recovery ? { recovery } : {}) },
    });
  },
);

export const POST = handler;
