/** CR-25 metadata/recovery admission. This power grants no case content, signature or
 * original authorization. Exact proposal/policy/approval binding and recoverable failure
 * classification remain mandatory in the durable recovery transaction and worker fence.
 */
import { activeMembership, activeRecusal, assessMandate, build, deny, instrumentOf, validInstant } from '../common'
import type { AuthorityFacts, AuthorityRequest, Decision, ProofObligationFacts, Reason } from '../ontology'

export const PROOF_RECOVERY_POWER = 'recover_proof'

export function decideProofObligation(req: AuthorityRequest, facts: AuthorityFacts, proof: ProofObligationFacts, now: Date): Decision {
  if (req.action !== 'proof:inspect' && req.action !== 'proof:recover') return deny(req, now, { code: 'ACTION_NOT_COVERED' })
  if (req.delegationId) return deny(req, now, { code: 'DELEGATION_INVALID', detail: 'proof recovery authority is personal and not delegable' })
  if (!validInstant(now) || !/^[a-f0-9]{64}$/.test(proof.envelopeDigest) ||
      !['pending', 'processing', 'settled', 'quarantined'].includes(proof.status) ||
      ![proof.attempts, proof.recoveryGeneration, proof.lifetimeAttempts, proof.generationBudget].every(n => Number.isSafeInteger(n) && n >= 0) ||
      proof.generationBudget < 1 || proof.attempts > proof.generationBudget || proof.lifetimeAttempts < proof.attempts) {
    return deny(req, now, { code: 'FACTS_CONTRADICTORY', detail: 'registry metadata is malformed' })
  }
  if (req.action === 'proof:recover' && proof.status !== 'quarantined') return deny(req, now, { code: 'STATE_NOT_ELIGIBLE' })
  if (!activeMembership(facts, req.organizationId)) return deny(req, now, { code: 'NOT_AN_ACTIVE_MEMBER' })
  if (facts.mandates.some(m => m.principalUserId === req.principalUserId &&
      (m.kind === 'executive_office' || m.kind === 'financial') && assessMandate(m, req.organizationId, now).effective)) {
    return deny(req, now, { code: 'SEGREGATION_OF_DUTIES', detail: 'recovery oversight cannot coexist with operational authority' })
  }
  const recused = activeRecusal(facts.recusals, req.principalUserId, req.resource, req.organizationId, now)
    ?? activeRecusal(facts.recusals, req.principalUserId,
      { type: 'case', id: proof.claimId, organizationId: req.organizationId }, req.organizationId, now)
  if (recused) return deny(req, now, { code: 'RECUSED', ref: recused.id })
  const misses: Reason[] = []
  for (const mandate of facts.mandates) {
    if (mandate.kind !== 'governance_review' || mandate.principalUserId !== req.principalUserId) continue
    const verdict = assessMandate(mandate, req.organizationId, now)
    if (!verdict.effective) { misses.push(...verdict.reasons); continue }
    if (!mandate.powers.includes(PROOF_RECOVERY_POWER)) { misses.push({ code: 'ACTION_NOT_COVERED', ref: mandate.id }); continue }
    if (!mandate.scope.resourceIds?.includes(proof.id)) { misses.push({ code: 'OUT_OF_SCOPE', ref: mandate.id }); continue }
    if (!validInstant(mandate.acceptedAt) || mandate.acceptedAt > now) { misses.push({ code: 'NOT_ACCEPTED', ref: mandate.id }); continue }
    return build({ req, now, effect: 'allow', reasons: [{ code: 'ALLOWED_BY_MANDATE', ref: mandate.id }],
      authority: [{ kind: 'mandate', id: mandate.id, instrument: instrumentOf(mandate) }],
      obligations: req.action === 'proof:inspect' ? ['read_only'] : [] })
  }
  return deny(req, now, { code: 'NO_SOURCE_OF_AUTHORITY', detail: 'explicit accepted obligation-scoped recover_proof mandate required' }, ...misses)
}
