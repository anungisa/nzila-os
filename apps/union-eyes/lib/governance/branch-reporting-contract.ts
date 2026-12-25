import { z } from 'zod'

/** One fixed release, not a query interface or recurring reporting permission. */
export const BRANCH_REPORTING_POLICY_KEY = 'branch-reporting-policy'
const principal = z.string().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f]+$/)
export const branchReportingCohortSchema = z.array(z.guid()).length(22).refine(
  ids => new Set(ids).size === 22 && ids.every((id, index) => id === [...ids].sort()[index]),
  'Exactly 22 distinct, sorted branch organizations are required',
)
export const branchReportingPolicySchema = z.strictObject({
  schema: z.literal('ue.branch-reporting-policy.v1'),
  organizationId: z.guid(),
  publisherUserId: principal,
  recipientNationalOrganizationId: z.guid(),
  recipientUserId: principal,
  purpose: z.literal('national_governance_oversight'),
  metricSet: z.literal('primary_intake_phase_counts_v1'),
  cohortOrganizationIds: branchReportingCohortSchema,
  publicationMonth: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  state: z.enum(['active', 'revoked']),
  notBefore: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
}).superRefine((p, ctx) => {
  if (!p.cohortOrganizationIds.includes(p.organizationId) || p.cohortOrganizationIds.includes(p.recipientNationalOrganizationId))
    ctx.addIssue({ code: 'custom', message: 'Branch must belong to the cohort; recipient must not' })
  const start = Date.parse(p.notBefore), end = Date.parse(p.expiresAt)
  if (!(end > start && end - start <= 31 * 86400000) || new Date(start).toISOString().slice(0, 7) !== p.publicationMonth ||
      new Date(end - 1).toISOString().slice(0, 7) !== p.publicationMonth)
    ctx.addIssue({ code: 'custom', message: 'Finite window must fit the publication month and 31 days' })
})
export type BranchReportingPolicy = z.infer<typeof branchReportingPolicySchema>
export const nationalBranchReportRequestSchema = z.strictObject({ branchOrganizationIds: branchReportingCohortSchema })
export const BRANCH_REPORTING_HONESTY = 'Primary intakes only; a formal continuation remains one primary intake. Counts are immutable publication snapshots, not live caseloads. No rows, branch comparisons, ranks or individual probabilities. One lifetime release per branch; recurring releases require a separate privacy review.'
