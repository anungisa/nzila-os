import { z } from 'zod'

export const INSTITUTIONAL_INTERVENTION_PREFIX = 'institutional-intervention.'
export const interventionInstrumentKey = (constituent: string) => `${INSTITUTIONAL_INTERVENTION_PREFIX}${constituent}`
/** Existing governance-review powers only. Adoption never changes an issuance-rule ceiling. */
export const targetReviewPowers = ['monitor','access_evidence','issue_finding','request_corrective_action','enforce'] as const
export const interventionPowers = ['review_governance_recovery', 'coordinate_governance_restoration'] as const
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const evidence = z.array(z.strictObject({ documentId: z.guid(), sha256: digest })).min(1).max(10)
  .refine(rows => new Set(rows.map(row => row.documentId)).size === rows.length, 'Evidence documents must be unique')

/** An independently adopted institutional interpretation, not a provider receipt or a cross-tenant grant. */
export const institutionalInterventionSchema = z.strictObject({
  schema: z.literal('ue.institutional-intervention.v1'),
  parentOrganizationId: z.guid(),
  constituentOrganizationId: z.guid(),
  governingInstrument: z.string().trim().min(3).max(500),
  evidenceReferences: evidence,
  targetMandate: z.strictObject({ id: z.guid(), trusteeUserId: z.string().min(1).max(255),
    reviewIds: z.array(z.guid()).min(1).max(100).refine(ids => new Set(ids).size === ids.length),
    powers: z.array(z.enum(targetReviewPowers)).min(1).max(targetReviewPowers.length).refine(powers=>new Set(powers).size===powers.length,'Review powers must be unique'),
  }).optional(),
  allowedPowers: z.array(z.enum(interventionPowers)).min(1).max(2)
    .refine(powers => new Set(powers).size === powers.length, 'Powers must be unique'),
  effectiveAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  maximumTermDays: z.number().int().min(1).max(730),
  delegation: z.literal('prohibited'),
  constituentAdmission: z.literal('independent_target_kernel_required'),
  restoration: z.literal('review_each_suspended_mandate'),
}).superRefine((value, context) => {
  if (value.parentOrganizationId === value.constituentOrganizationId) context.addIssue({ code: 'custom', message: 'Distinct parent and constituent required' })
  if (Date.parse(value.expiresAt) <= Date.parse(value.effectiveAt)) context.addIssue({ code: 'custom', message: 'Instrument expiry must follow its effective instant' })
})

export type InterventionProposalScope = {
  parentOrganizationId: string; constituentOrganizationId: string; sourceInstrument: string;
  evidenceReferences: Array<{ documentId: string; sha256: string }>;
  requestedPowers: string[]; effectiveAt: string; expiresAt: string;
}

/** Scope comparison only. The transaction reader must first authenticate the adopted version. */
export function interventionScopeProblem(content: unknown, proposal: InterventionProposalScope, now: number): string | null {
  const parsed = institutionalInterventionSchema.safeParse(content)
  if (!parsed.success || !Number.isFinite(now)) return 'GOVERNING_INSTRUMENT_INVALID'
  const policy = parsed.data
  if (policy.parentOrganizationId !== proposal.parentOrganizationId || policy.constituentOrganizationId !== proposal.constituentOrganizationId ||
    policy.governingInstrument !== proposal.sourceInstrument) return 'GOVERNING_INSTRUMENT_BINDING_MISMATCH'
  const start = Date.parse(proposal.effectiveAt), end = Date.parse(proposal.expiresAt)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end <= now || now < Date.parse(policy.effectiveAt) ||
    now >= Date.parse(policy.expiresAt) || start < Date.parse(policy.effectiveAt) || end > Date.parse(policy.expiresAt) ||
    end - start > policy.maximumTermDays * 86_400_000) return 'INTERVENTION_TERM_OUTSIDE_INSTRUMENT'
  if (!proposal.requestedPowers.length || new Set(proposal.requestedPowers).size !== proposal.requestedPowers.length ||
    proposal.requestedPowers.some(power => !policy.allowedPowers.includes(power as typeof interventionPowers[number]))) return 'INTERVENTION_POWER_OUTSIDE_INSTRUMENT'
  if (!proposal.evidenceReferences.length || proposal.evidenceReferences.some(reference =>
    !policy.evidenceReferences.some(allowed => allowed.documentId === reference.documentId && allowed.sha256 === reference.sha256))) {
    return 'INTERVENTION_EVIDENCE_OUTSIDE_INSTRUMENT'
  }
  return null
}
