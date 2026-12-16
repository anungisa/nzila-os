/**
 * Content contracts of the policy instruments the platform itself reads. A version whose content the reader would refuse is
 * refused when it is appended, so an organization never approves a policy that silently confers nothing. Readers still fail
 * closed on unreadable content (a version adopted before this check, or a contract that later tightens).
 */
import type { z } from 'zod'
import { PRIVACY_NOTIFICATION_PREFIX, privacyNotificationAssessmentSchema, privacyNotificationKey } from '@/lib/operations/privacy-notification-assessment'
import { RIGHTS_POLICY_KEY, rightsPolicySchema } from '@/lib/membership/lifecycle/rights-policy'
import { GOVERNED_MATTER_POLICY_KEY, governedMatterPolicySchema } from '@/lib/governed-matters/rules'
import { COMMUNICATION_POLICY_KEY, communicationPolicySchema } from '@/lib/notifications/communication-policy'
import { RETENTION_POLICY_KEY, retentionPolicySchema } from '@/lib/retention/policy'

const POLICY_CONTENT: Readonly<Record<string, z.ZodTypeAny>> = {
  [RIGHTS_POLICY_KEY]: rightsPolicySchema,
  [GOVERNED_MATTER_POLICY_KEY]: governedMatterPolicySchema,
  [COMMUNICATION_POLICY_KEY]: communicationPolicySchema,
  [RETENTION_POLICY_KEY]: retentionPolicySchema,
}

/** The reason a policy version's content would be unreadable, or null when it is readable (or its key has no platform reader). */
export function instrumentContentProblem(kind: string, key: string, content: unknown): string | null {
  if (key.startsWith(PRIVACY_NOTIFICATION_PREFIX)) {
    const assessment = privacyNotificationAssessmentSchema.safeParse(content)
    if (kind !== 'policy' || !assessment.success || privacyNotificationKey(assessment.data.incidentId) !== key) return 'Privacy assessment must bind this incident and an exact required-recipient inventory.'
  }
  const schema = kind === 'policy' ? POLICY_CONTENT[key] : undefined
  if (!schema) return null
  const parsed = schema.safeParse(content)
  return parsed.success ? null : parsed.error.issues.map((issue) => issue.message).join('; ')
}
