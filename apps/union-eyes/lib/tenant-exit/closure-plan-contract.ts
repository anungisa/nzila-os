import { z } from 'zod'
import {providerDispositionAttestationSchema} from './disposition-attestation-contract'

export const EXIT_CLOSURE_PLAN_PREFIX = 'exit-closure-plan.'
export const EXIT_ACCESS_SURFACES = [
  'auth_memberships', 'auth_organization_sessions', 'inbound_sources', 'inbound_credentials',
  'integration_api_keys', 'credential_bindings', 'scim_configurations', 'support_grants',
  'integration_webhooks', 'api_access_tokens', 'document_access_grants',
  'external_document_access_grants', 'external_matter_access_grants', 'sso_sessions',
] as const
const principal = z.string().min(1).max(200).regex(/^[A-Za-z0-9._:@-]+$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const instant = z.int().positive().max(8_640_000_000_000_000)
const evidenceReference = z.strictObject({ versionId: z.uuid(), contentSha256: digest })

const residual = z.strictObject({
  obligationId: z.uuid(),
  kind: z.enum(['legal_hold', 'retention', 'privacy_notice', 'disposition', 'decision_proof', 'contractual_continuity']),
  recordId: z.uuid(), authority: evidenceReference,
  responsiblePrincipalId: principal,
  handling: z.enum(['retain_and_review', 'settle_before_termination']), reviewAt: instant,
})

/** An adopted, institution-specific plan. Declared commitments do not prove that
 * access ended, residual obligations were reconciled, or deletion is authorized.
 */
export const tenantExitClosurePlanSchema = z.strictObject({
  schema: z.literal('ue.exit-closure-plan.v1'), state: z.enum(['active', 'revoked']),
  organizationId: z.uuid(), programmeId: z.uuid(), initiatedBy: principal,
  exportManifestSha256: digest, informationInventory: evidenceReference,
  transfer: z.strictObject({ operationId: z.uuid(), enrollmentVersionId: z.uuid(),
    recipientId: principal, destinationId: principal, objectSetSha256: digest }),
  effectiveAt: instant, expiresAt: instant,
  organizationOnly: z.literal(true), globalAccountTermination: z.literal(false),
  retainedRecordsDeletionAuthorized: z.literal(false),
  accessSurfaces: z.array(z.strictObject({
    surface: z.enum(EXIT_ACCESS_SURFACES), organizationId: z.uuid(),
    handling: z.enum(['terminate', 'retain_for_residual', 'not_applicable']),
    residualObligationId: z.uuid().nullable(), sourceInstrument: z.string().trim().min(10).max(2000),
  })).length(EXIT_ACCESS_SURFACES.length),
  residualObligations: z.array(residual).max(500),
  providerDispositionAttestations:z.array(providerDispositionAttestationSchema).max(100).default([]),
  sourceInstrument: z.string().trim().min(10).max(2000),
}).superRefine((plan, context) => {
  const problem = (message: string) => context.addIssue({ code: 'custom', message })
  if (plan.expiresAt <= plan.effectiveAt) problem('Closure plan window is invalid')
  if (new Set(plan.accessSurfaces.map(value => value.surface)).size !== EXIT_ACCESS_SURFACES.length)
    problem('Every required access surface must occur exactly once')
  const obligations = new Map(plan.residualObligations.map(value => [value.obligationId, value]))
  if (obligations.size !== plan.residualObligations.length ||
      new Set(plan.residualObligations.map(value => value.kind + ':' + value.recordId)).size !== plan.residualObligations.length)
    problem('Residual obligations must be unique')
  if(new Set(plan.providerDispositionAttestations.map(a=>a.copyId+':'+a.resourceId)).size!==plan.providerDispositionAttestations.length)problem('Duplicate exact provider attestation')
  for(const a of plan.providerDispositionAttestations){
    if(!plan.residualObligations.some(o=>o.kind==='disposition'&&o.handling==='settle_before_termination'&&o.recordId===a.retentionObligationId&&o.authority.versionId===a.retentionPlanVersionId&&o.authority.contentSha256===a.retentionPlanSha256))problem('External attestation requires exact adopted disposition authority')
    if(Date.parse(a.expiresAt)>plan.expiresAt)problem('External attestation exceeds closure validity')
  }
  for (const surface of plan.accessSurfaces) {
    if (surface.organizationId !== plan.organizationId) problem('Access scope must be this organization')
    if (surface.handling === 'retain_for_residual') {
      const obligation = surface.residualObligationId && obligations.get(surface.residualObligationId)
      if (!obligation || obligation.handling !== 'retain_and_review') problem('Retained access requires an assigned continuity obligation')
    } else if (surface.residualObligationId !== null) problem('Unexpected residual obligation on access surface')
  }
})
export type TenantExitClosurePlan = z.infer<typeof tenantExitClosurePlanSchema>

export function tenantExitClosurePolicyProblem(key: string, content: unknown): string | null {
  if (!key.startsWith(EXIT_CLOSURE_PLAN_PREFIX)) return null
  const parsed = tenantExitClosurePlanSchema.safeParse(content)
  return parsed.success && key === EXIT_CLOSURE_PLAN_PREFIX + parsed.data.programmeId
    ? null : 'TENANT_EXIT_CLOSURE_PLAN_INVALID'
}

const viewBoundaries = {
  terminationAuthorized: z.literal(false), residualReconciliationVerified: z.literal(false),
  disposalAuthorized: z.literal(false), globalAccountTermination: z.literal(false),
}
export const tenantExitClosurePlanViewSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.enum(['adoption_required', 'invalid_authority', 'revoked',
    'programme_binding_unavailable', 'information_inventory_unverified']), ...viewBoundaries }),
  z.strictObject({ state: z.literal('adopted'), ...viewBoundaries,
    organizationId: z.uuid(), programmeId: z.uuid(), versionId: z.uuid(), contentSha256: digest,
    effectiveAt: instant, expiresAt: instant,
    plannedAccessSurfaces: z.array(z.strictObject({ surface: z.enum(EXIT_ACCESS_SURFACES),
      handling: z.enum(['terminate', 'retain_for_residual', 'not_applicable']) })).length(EXIT_ACCESS_SURFACES.length),
    residualObligations: z.array(residual.pick({ obligationId: true, kind: true, responsiblePrincipalId: true,
      handling: true, reviewAt: true })).max(500),
  }),
])
export type TenantExitClosurePlanView = z.infer<typeof tenantExitClosurePlanViewSchema>
