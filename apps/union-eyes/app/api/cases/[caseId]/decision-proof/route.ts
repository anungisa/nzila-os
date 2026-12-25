/**
 * Case decision-proof status — GET /api/cases/[caseId]/decision-proof (CR-15)
 *
 * Lets a client that received HTTP 202 follow its filing's evidence without filing again. Read-only: it reports whether
 * the persisted case decision is verified in the canonical audit or platform NAR ledger, pending, or awaiting
 * operator reconciliation. It never seals or re-authorizes a decision.
 */
import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { claims } from '@/db/schema/claims-schema'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { logger } from '@/lib/logger'
import { getCaseActor, findReadableCase, caseAuthorizationResponse } from '@/lib/cases/case-authorization'
import { requireEntitlement } from '@/services/platform-economics/entitlement-guard'
import { authorizationDenialResponse } from '@/lib/api/authorization-denial'
import { inspectPlatformDecisionProof, platformDecisionCaseConflict, proofSettlementStatus } from '@/lib/audit/platform-decision-obligation'
import { decisionProofRegistryEnabled } from '@/lib/audit/decision-proof-registry-mode'
import { decisionProofRegistryPresentIn, inspectRegisteredCaseProofs } from '@/lib/audit/decision-proof-registry-runtime'
import { CASE_PROOF_STAGES, CASE_PROOF_TYPES, inspectCanonicalCaseProof, readCanonicalCaseProofsIn } from '@/lib/audit/canonical-case-proof-status'

export const dynamic = 'force-dynamic'

const ENVELOPES = { intake: 'decision_proof', escalation: 'escalationDecisionProof' } as const

export async function GET(_request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    const { caseId } = await params
    const actor = await getCaseActor()
    await requireEntitlement(actor.organizationId, 'grievance_case_suite')
    const found = await withRLSContext(async tx => {
      const readable = await findReadableCase(tx, actor, caseId)
      if (!readable) return null
      const [row] = await tx.select({ claimId: claims.claimId, metadata: claims.metadata }).from(claims)
        .where(and(eq(claims.claimId, readable.claimId), eq(claims.organizationId, actor.organizationId))).limit(1)
      if (!row) return null
      const canonicalProofs = await readCanonicalCaseProofsIn(tx, { organizationId: actor.organizationId, claimId: row.claimId })
      const registryPresent = await decisionProofRegistryPresentIn(tx)
      return { ...row, canonicalProofs, registryPresent }
    })
    if (!found) {
      return NextResponse.json({ error: 'NOT_FOUND', message: `Case '${caseId}' not found.` }, { status: 404 })
    }

    const metadata = (found.metadata ?? {}) as Record<string, unknown>
    const scope = { organizationId: actor.organizationId, claimId: found.claimId }
    if (decisionProofRegistryEnabled() && !found.registryPresent) {
      throw new Error('UE_DECISION_PROOF_REGISTRY_NOT_INSTALLED')
    }
    const registered = found.registryPresent
      ? await inspectRegisteredCaseProofs(actor.organizationId, found.claimId) : null
    const decisions = []
    for (const stage of CASE_PROOF_STAGES) {
      const value = metadata[ENVELOPES[stage]]
      const settlement = registered?.get(stage) ?? platformDecisionCaseConflict(value, {
        ...scope, decisionType: CASE_PROOF_TYPES[stage],
      }) ?? await inspectPlatformDecisionProof(value, { requireProviderObject: true })
      const canonical = await inspectCanonicalCaseProof(found.canonicalProofs, stage, scope)
      if (canonical && settlement) {
        decisions.push({ stage, storage: 'conflicting', state: 'reconciliation_required', status: 'reconciliation_required', decisionId: null, resubmissionRequired: false })
      } else if (canonical) {
        decisions.push({ stage, storage: 'canonical_audit', ...canonical })
      } else if (settlement) {
        decisions.push({ stage, storage: 'platform_ledger', ...proofSettlementStatus(settlement) })
      }
    }
    const sources = new Set(decisions.map(({ storage }) => storage))
    const mode = sources.size === 0 ? 'no_persisted_proof'
      : sources.size > 1 || sources.has('conflicting') ? 'mixed'
      : sources.has('canonical_audit') ? 'canonical_audit' : 'platform_ledger'
    return NextResponse.json({ caseId: found.claimId, mode, decisions }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const denied = caseAuthorizationResponse(error) ?? authorizationDenialResponse(error)
    if (denied) return denied
    logger.error('Failed to read case decision proof status', error as Error)
    return NextResponse.json({ error: 'INTERNAL_ERROR', message: 'Failed to read decision proof status.' }, { status: 500 })
  }
}
