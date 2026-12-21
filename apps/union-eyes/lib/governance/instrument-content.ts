import { BRANCH_REPORTING_POLICY_KEY, branchReportingPolicySchema } from './branch-reporting-contract'
/**
 * Content contracts of the policy instruments the platform itself reads. A version whose content the reader would refuse is
 * refused when it is appended, so an organization never approves a policy that silently confers nothing. Readers still fail
 * closed on unreadable content (a version adopted before this check, or a contract that later tightens).
 */
import type { z } from 'zod'
import { privateAuthorContentProblem, PRIVATE_AUTHOR_TRANSITION_PREFIX, PRIVATE_AUTHOR_ACCEPTANCE_PREFIX } from './private-author-transition-contract'
import { retentionObligationKey, retentionObligationSchema, RETENTION_OBLIGATION_PREFIX } from '@/lib/retention/retention-obligation-contract'
import { privacyDeliveryPlanSchema, privacyDeliveryKey } from '@/lib/operations/privacy-notice-delivery-contract'
import { RESTORATION_POLICY_PREFIX, RESTORATION_RECEIPT_PREFIX, institutionalRestorationSchema, restorationPolicyKey } from './institutional-restoration-contract'
import { INSTITUTIONAL_INTERVENTION_PREFIX, institutionalInterventionSchema, interventionInstrumentKey } from './institutional-intervention-contract'
import { PRIVACY_NOTIFICATION_PREFIX, privacyNotificationAssessmentSchema, privacyNotificationKey } from '@/lib/operations/privacy-notification-assessment'
import { RIGHTS_POLICY_KEY, rightsPolicySchema } from '@/lib/membership/lifecycle/rights-policy'
import { GOVERNED_MATTER_POLICY_KEY, governedMatterPolicySchema } from '@/lib/governed-matters/rules'
import { COMMUNICATION_POLICY_KEY, communicationPolicySchema } from '@/lib/notifications/communication-policy'
import { RETENTION_POLICY_KEY, retentionPolicySchema } from '@/lib/retention/policy'
import { INFORMATION_INVENTORY_KEY, informationInventorySchema } from '@/lib/retention/information-inventory-contract'
import { RETENTION_EXECUTION_PLAN_KEY, retentionExecutionPlanSchema } from '@/lib/retention/retention-execution-plan-contract'
import { NAR_SIGNING_IDENTITY_PREFIX, narSigningIdentityContentProblem } from '@/lib/audit/nar-signing-identity-contract'
import { PROOF_RECOVERY_POLICY_KEY, proofRecoveryPolicySchema } from '@/lib/audit/decision-proof-recovery-contract'
import { EXIT_PORTABILITY_PREFIX, portabilityClassificationPolicyProblem } from '@/lib/tenant-exit/portability-contract'
import { EXIT_CLOSURE_PLAN_PREFIX, tenantExitClosurePolicyProblem } from '@/lib/tenant-exit/closure-plan-contract'
import { TRANSFER_ENROLLMENT_PREFIX, transferEnrollmentPolicyProblem } from '@/lib/tenant-exit/transfer-enrollment-contract'

const POLICY_CONTENT: Readonly<Record<string, z.ZodTypeAny>> = {
  [BRANCH_REPORTING_POLICY_KEY]: branchReportingPolicySchema,
  [RIGHTS_POLICY_KEY]: rightsPolicySchema,
  [GOVERNED_MATTER_POLICY_KEY]: governedMatterPolicySchema,
  [COMMUNICATION_POLICY_KEY]: communicationPolicySchema,
  [RETENTION_POLICY_KEY]: retentionPolicySchema,
  [INFORMATION_INVENTORY_KEY]: informationInventorySchema,
  [RETENTION_EXECUTION_PLAN_KEY]: retentionExecutionPlanSchema,
  [PROOF_RECOVERY_POLICY_KEY]: proofRecoveryPolicySchema,
}

/** The reason a policy version's content would be unreadable, or null when it is readable (or its key has no platform reader). */
export function instrumentContentProblem(kind: string, key: string, content: unknown): string | null {
  if (key.startsWith(PRIVATE_AUTHOR_TRANSITION_PREFIX) || key.startsWith(PRIVATE_AUTHOR_ACCEPTANCE_PREFIX)) return privateAuthorContentProblem(kind,key,content)
  if (key.startsWith(RETENTION_OBLIGATION_PREFIX)) {
    const obligation = retentionObligationSchema.safeParse(content)
    return kind === 'policy' && obligation.success && retentionObligationKey(obligation.data.obligationId) === key
      ? null : 'Retention obligations require an exact policy, inventory, catalogue and class decisions.'
  }
  if (key.startsWith('privacy-delivery.')) {
    const plan = privacyDeliveryPlanSchema.safeParse(content)
    return kind === 'policy' && plan.success && privacyDeliveryKey(plan.data.incidentId) === key
      ? null : 'Privacy delivery requires an exact incident, assessment, provider and recipient routing plan.'
  }
  if (key.startsWith(NAR_SIGNING_IDENTITY_PREFIX)) return narSigningIdentityContentProblem(kind, key, content)
  if (key.startsWith(RESTORATION_RECEIPT_PREFIX)) return 'Restoration receipts are reserved for verified transition recording.'
  if (key.startsWith(RESTORATION_POLICY_PREFIX)) {
    const plan = institutionalRestorationSchema.safeParse(content)
    if (kind !== 'policy' || !plan.success || restorationPolicyKey(plan.data.organizationId) !== key) return 'Restoration requires an exact target-owned predecessor, successor or accepted office plan.'
    return null
  }
  if (key.startsWith(EXIT_PORTABILITY_PREFIX)) {
    if (kind !== 'policy') return 'Exit portability classification is a reserved policy instrument.'
    return portabilityClassificationPolicyProblem(key, content)
  }
  if (key.startsWith(EXIT_CLOSURE_PLAN_PREFIX)) {
    if (kind !== 'policy') return 'Exit closure planning is a reserved policy instrument.'
    return tenantExitClosurePolicyProblem(key, content)
  }
  if (key.startsWith(TRANSFER_ENROLLMENT_PREFIX)) {
    if (kind !== 'policy') return 'Transfer enrollment is a reserved policy instrument.'
    return transferEnrollmentPolicyProblem(key, content)
  }
  if (key.startsWith(INSTITUTIONAL_INTERVENTION_PREFIX)) {
    const instrument = institutionalInterventionSchema.safeParse(content)
    if (kind !== 'policy' || !instrument.success || interventionInstrumentKey(instrument.data.constituentOrganizationId) !== key) return 'Institutional intervention must bind the exact constituent, finite scope and independent target admission.'
  }
  if (key.startsWith(PRIVACY_NOTIFICATION_PREFIX)) {
    const assessment = privacyNotificationAssessmentSchema.safeParse(content)
    if (kind !== 'policy' || !assessment.success || privacyNotificationKey(assessment.data.incidentId) !== key) return 'Privacy assessment must bind this incident and an exact required-recipient inventory.'
  }
  if (POLICY_CONTENT[key] && kind !== 'policy') return 'This platform contract is reserved for a policy instrument.'
  const schema = kind === 'policy' ? POLICY_CONTENT[key] : undefined
  if (!schema) return null
  const parsed = schema.safeParse(content)
  return parsed.success ? null : parsed.error.issues.map((issue) => issue.message).join('; ')
}
