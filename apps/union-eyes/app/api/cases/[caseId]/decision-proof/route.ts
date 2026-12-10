/**
 * Case decision-proof status — GET /api/cases/[caseId]/decision-proof (CR-15)
 *
 * Lets a client that received HTTP 202 follow its filing's evidence without filing again. Read-only: it reports whether
 * each committed decision envelope of a case the caller may read is verified in the platform NAR ledger, pending, or
 * awaiting operator reconciliation. It never seals or re-authorizes a decision.
 */
import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { claims } from '@/db/schema/claims-schema'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { logger } from '@/lib/logger'
import { getCaseActor, findReadableCase, caseAuthorizationResponse } from '@/lib/cases/case-authorization'
import { requireEntitlement } from '@/services/platform-economics/entitlement-guard'
import { authorizationDenialResponse } from '@/lib/api/authorization-denial'
import { currentStateContextEnabled } from '@/lib/auth/canonical-bootstrap'
import { inspectPlatformDecisionProof, platformDecisionCaseConflict, proofSettlementStatus } from '@/lib/audit/platform-decision-obligation'
import { decisionProofRegistryEnabled } from '@/lib/audit/decision-proof-registry-mode'
import { inspectRegisteredCaseProofs } from '@/lib/audit/decision-proof-registry-runtime'

export const dynamic = 'force-dynamic'

const ENVELOPES = { intake: 'decision_proof', escalation: 'escalationDecisionProof' } as const
const DECISIONS = { intake: 'union.grievance.intake.submitted', escalation: 'union.case.escalated' } as const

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
      return row ?? null
    })
    if (!found) {
      return NextResponse.json({ error: 'NOT_FOUND', message: `Case '${caseId}' not found.` }, { status: 404 })
    }

    const metadata = (found.metadata ?? {}) as Record<string, unknown>
    const canonical = currentStateContextEnabled()
    const registered = !canonical && decisionProofRegistryEnabled()
      ? await inspectRegisteredCaseProofs(actor.organizationId, found.claimId) : null
    const decisions = []
    for (const stage of ['intake', 'escalation'] as const) {
      const value = metadata[ENVELOPES[stage]]
      const settlement = registered?.get(stage) ?? platformDecisionCaseConflict(value, {
        organizationId: actor.organizationId, claimId: found.claimId, decisionType: DECISIONS[stage],
      }) ?? await inspectPlatformDecisionProof(value)
      if (settlement) decisions.push({ stage, ...proofSettlementStatus(settlement) })
    }
    // Canonical mode seals inside the business transaction, so a committed case's proof is verified by construction.
    const mode = canonical ? 'sealed_in_transaction' : 'platform_ledger'
    return NextResponse.json({ caseId: found.claimId, mode, decisions }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const denied = caseAuthorizationResponse(error) ?? authorizationDenialResponse(error)
    if (denied) return denied
    logger.error('Failed to read case decision proof status', error as Error)
    return NextResponse.json({ error: 'INTERNAL_ERROR', message: 'Failed to read decision proof status.' }, { status: 500 })
  }
}
