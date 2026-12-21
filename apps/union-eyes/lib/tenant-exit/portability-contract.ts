import { z } from 'zod'
import { institutionClassificationSchema } from './institution-catalogue-contract'
import { DATA_CLASS_IDS } from '@/lib/retention/data-classes'

export const EXIT_PORTABILITY_PREFIX = 'exit-portability.'
export const PORTABILITY_MAX_CONTENTS = 10
export const PORTABILITY_CONTENT_MAX_BYTES = 384 * 1024
const principal = z.string().min(1).max(200).regex(/^[A-Za-z0-9._:@-]+$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const instant = z.int().positive().max(8_640_000_000_000_000)
const reference = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.\/-]{2,199}$/)
const source = { sourceSha256: digest, sourceBytes: z.int().positive().max(PORTABILITY_CONTENT_MAX_BYTES) }
const informationClass = z.enum(['member_submission', 'member_disclosable', 'union_working', 'union_restricted',
  'third_party_restricted', 'privileged', 'counsel_controlled'])
const content = z.discriminatedUnion('profile', [
  z.strictObject({ profile: z.literal('case_record_v1'), dataClass: z.literal('case_file'), caseId: z.uuid(), ...source }),
  z.strictObject({ profile: z.literal('case_document_reference_v1'), dataClass: z.literal('document'),
    caseId: z.uuid(), documentId: z.uuid(), informationClass, ...source }),
  // Classifying bytes does not make their source/recipient/purpose adapter available.
  z.strictObject({ profile: z.literal('document_bytes_v1'), dataClass: z.literal('document'),
    caseId: z.uuid(), documentId: z.uuid(), versionId: z.uuid(), informationClass, ...source }),
])

/** Exact content commitments, never SQL selectors or a declaration that an entire
 * class/estate is portable. Inventory, adopted classification and live content
 * authorization are separate requirements.
 */
export const portabilityClassificationSchema = z.strictObject({
  schema: z.literal('ue.exit-portability-classification.v1'), state: z.enum(['active', 'revoked']),
  organizationId: z.uuid(), programmeId: z.uuid(), capturePrincipalId: principal,
  scope: z.literal('explicit_contents_only'), organizationComplete: z.literal(false),
  purpose: z.strictObject({ mode: z.enum(['requester_copy', 'institutional_successor']),
    statement: z.string().trim().min(10).max(1000), authorityReference: reference }),
  recipient: z.strictObject({ principalId: principal, institutionId: z.uuid() }),
  destination: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('requester_download') }),
    z.strictObject({ kind: z.literal('enrolled_destination'), destinationId: principal, enrollmentVersionId: z.uuid() }),
  ]),
  informationInventory: z.strictObject({ versionId: z.uuid(), contentSha256: digest }),
  validFrom: instant, expiresAt: instant,
  classes: z.array(z.strictObject({ dataClass: z.string().refine(value => DATA_CLASS_IDS.includes(value)),
    disposition: z.enum(['portable_exact_contents', 'retain', 'withhold']), authorityReference: reference,
  })).length(DATA_CLASS_IDS.length),
  contents: z.array(content).min(1).max(PORTABILITY_MAX_CONTENTS),
  sourceInstrument: z.string().trim().min(10).max(2000),
}).superRefine((plan, context) => {
  const issue = (message: string) => context.addIssue({ code: 'custom', message })
  if (plan.expiresAt <= plan.validFrom) issue('Classification window is invalid')
  if (new Set(plan.classes.map(entry => entry.dataClass)).size !== DATA_CLASS_IDS.length)
    issue('Each governed data class must be explicitly classified once')
  if (new Set(plan.contents.map(entry => entry.profile + ':' + entry.caseId + ':' + ('documentId' in entry ? entry.documentId : ''))).size !== plan.contents.length)
    issue('Content commitments must be unique')
  for (const entry of plan.contents) {
    if (plan.classes.find(candidate => candidate.dataClass === entry.dataClass)?.disposition !== 'portable_exact_contents')
      issue('Content has no exact portability classification')
  }
  if (plan.classes.some(entry => entry.disposition === 'portable_exact_contents' && !plan.contents.some(item => item.dataClass === entry.dataClass)))
    issue('Portable classes must name exact content commitments')
  if (plan.purpose.mode === 'requester_copy' && (plan.recipient.principalId !== plan.capturePrincipalId ||
      plan.recipient.institutionId !== plan.organizationId || plan.destination.kind !== 'requester_download'))
    issue('Requester copies must remain with the current actor in this institution')
  if (plan.purpose.mode === 'institutional_successor' && plan.destination.kind !== 'enrolled_destination')
    issue('Institutional transfers must name a governed destination')
})
export type PortabilityClassification = z.infer<typeof portabilityClassificationSchema>
export type PortabilityContent = PortabilityClassification['contents'][number]

export function portabilityClassificationPolicyProblem(key: string, value: unknown): string | null {
  if (!key.startsWith(EXIT_PORTABILITY_PREFIX)) return null
  const schema=typeof value==='object'&&value!==null&&'schema' in value&&value.schema==='ue.exit-institution-classification.v1'?institutionClassificationSchema:portabilityClassificationSchema
  const parsed = schema.safeParse(value)
  return parsed.success && key === EXIT_PORTABILITY_PREFIX + parsed.data.programmeId
    ? null : 'EXIT_PORTABILITY_CLASSIFICATION_INVALID'
}
