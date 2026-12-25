import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { decideCase, kernelDeps } from '@/lib/authority/store/route-adapter'
import { enforceDocumentRead, enforceAuthority } from '@/lib/authority/store/enforce'
import { actionForClass } from '@/lib/authority/document-class'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { assertAuthorityReadSetScope, type AuthorityReadSetScope } from '@/lib/authority/store/read-lock'
import { loadTypedDocumentCaseTarget } from '@/lib/documents/case-document-target'
import { decideRestrictedClassRelease, readLinkedDocumentClassFactsIn } from '@/lib/documents/restricted-class-withholding'
import { PORTABILITY_CONTENT_MAX_BYTES, type PortabilityContent } from './portability-contract'
import type { TenantExitActor } from './contract'
import { readPortabilityClock } from './portability-clock'

const short = z.string().max(200).nullable(), date = z.string().max(100).nullable()
const caseRecord = z.strictObject({
  claimId: z.uuid(), organizationId: z.uuid(), claimNumber: short, claimType: short, status: short, priority: short,
  incidentDate: date, location: z.string().max(16384).nullable(), description: z.string().max(131072).nullable(),
  desiredOutcome: z.string().max(131072).nullable(), filedDate: date, resolvedAt: date, closedAt: date, createdAt: date, updatedAt: date,
})

/** Stable UTF8 JSON for the fixed profile, independent of PostgreSQL object key order. */
function canonical(value: unknown, depth = 0): string {
  if (depth > 8) throw Error('EXIT_PORTABILITY_PROFILE_INVALID')
  if (Array.isArray(value)) return '[' + value.map(item => canonical(item, depth + 1)).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
      throw Error('EXIT_PORTABILITY_PROFILE_INVALID')
    return '{' + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key], depth + 1)).join(',') + '}'
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))
    return JSON.stringify(value)
  throw Error('EXIT_PORTABILITY_PROFILE_INVALID')
}
export function portabilityProfileCommitment(value: unknown) {
  const bytes = Buffer.from(canonical(value), 'utf8')
  if (!bytes.length || bytes.length > PORTABILITY_CONTENT_MAX_BYTES) throw Error('EXIT_PORTABILITY_SOURCE_TOO_LARGE')
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') }
}
async function sourceCaseAuthority(tx: RLSTx, actor: TenantExitActor, caseId: string, exec: SqlExecutor) {
  const now = await readPortabilityClock(exec)
  for (const action of ['case:export_sealed_evidence', 'case:read_internal'] as const)
    if ((await decideCase(tx, { ...actor, caseId, action }, { ...kernelDeps, now: () => now })).effect !== 'allow') return false
  return true
}

/** Called only after exact current kernel export/read admission and the complete
 * source read fence. Fixed fields only: no notes, audit payloads, member records,
 * document titles/locations or catalog-selected columns are materialized.
 */
export async function readPortabilityProfileIn(tx: RLSTx, actor: TenantExitActor, item: PortabilityContent,
  readScope: { exec: SqlExecutor; scope: AuthorityReadSetScope }) {
  if (item.profile === 'document_bytes_v1') return null
  if (!readScope?.exec || !readScope.scope) throw Error('EXIT_PORTABILITY_READ_SCOPE_REQUIRED')
  const { exec, scope } = readScope
  for (const resourceId of [item.caseId, ...('documentId' in item ? [item.documentId] : [])])
    await assertAuthorityReadSetScope(exec, scope, { principalUserId: actor.userId, organizationId: actor.organizationId, resourceId })
  if (!await sourceCaseAuthority(tx, actor, item.caseId, exec)) return null
  if (item.profile === 'case_record_v1') {
    const rows = (await exec.query<{ record: unknown; too_large: boolean }>(`SELECT
      jsonb_build_object('claimId',c.claim_id,'organizationId',c.organization_id,
        'claimNumber',CASE WHEN octet_length(c.claim_number::text)<=200 THEN c.claim_number ELSE NULL END,
        'claimType',CASE WHEN octet_length(c.claim_type::text)<=200 THEN c.claim_type ELSE NULL END,
        'status',CASE WHEN octet_length(c.status::text)<=200 THEN c.status ELSE NULL END,
        'priority',CASE WHEN octet_length(c.priority::text)<=200 THEN c.priority ELSE NULL END,'incidentDate',c.incident_date,
        'location',CASE WHEN octet_length(c.location)<=16384 THEN c.location ELSE NULL END,
        'description',CASE WHEN octet_length(c.description)<=131072 THEN c.description ELSE NULL END,
        'desiredOutcome',CASE WHEN octet_length(c.desired_outcome)<=131072 THEN c.desired_outcome ELSE NULL END,
        'filedDate',c.filed_date,'resolvedAt',c.resolved_at,'closedAt',c.closed_at,'createdAt',c.created_at,'updatedAt',c.updated_at) AS record,
      (coalesce(octet_length(c.claim_number::text),0)>200 OR coalesce(octet_length(c.claim_type::text),0)>200
        OR coalesce(octet_length(c.status::text),0)>200 OR coalesce(octet_length(c.priority::text),0)>200
        OR coalesce(octet_length(c.location),0)>16384 OR coalesce(octet_length(c.description),0)>131072
        OR coalesce(octet_length(c.desired_outcome),0)>131072) AS too_large
      FROM public.claims c WHERE c.organization_id=$1::uuid AND c.claim_id=$2::uuid FOR SHARE`,
    [actor.organizationId, item.caseId])).rows
    if (rows.length !== 1 || rows[0].too_large !== false) return null
    const parsed = caseRecord.safeParse(rows[0].record)
    if (!parsed.success || parsed.data.claimId !== item.caseId || parsed.data.organizationId !== actor.organizationId) return null
    if (!await sourceCaseAuthority(tx, actor, item.caseId, exec)) return null
    return { profile: item.profile, caseId: item.caseId, record: parsed.data }
  }
  const links = (await exec.query(`SELECT 1 FROM public.document_links
    WHERE organization_id=$1::uuid AND document_id=$2::uuid LIMIT 2`, [actor.organizationId, item.documentId])).rows
  if (links.length !== 1) return null
  const target = await loadTypedDocumentCaseTarget(exec, actor.organizationId, item.documentId)
  if (target?.kind !== 'claim' || target.id !== item.caseId) return null
  const facts = await readLinkedDocumentClassFactsIn(tx, actor.organizationId, item.caseId, [item.documentId], { lockDocuments: true })
  const fact = facts.get(item.documentId)
  if (!fact) return null
  const evaluatedAt = await readPortabilityClock(exec)
  const decision = await decideRestrictedClassRelease({ id: fact.id, submittedBy: fact.uploaded_by,
    privacyLabel: fact.privacy_label, containsLegalPrivilege: fact.contains_legal_privilege,
    thirdPartySensitive: fact.third_party_sensitive, admitted: true }, actor.userId, async (classification, documentId) => {
    const action = actionForClass(classification)
    return action !== null && (await enforceAuthority(exec, { ...kernelDeps, now: () => evaluatedAt }, {
      principalUserId: actor.userId, organizationId: actor.organizationId, action,
      resource: { type: 'case', id: item.caseId, organizationId: actor.organizationId }, documentId,
    }, { authenticated: true })).effect === 'allow'
  })
  if (!decision.released || decision.class !== item.informationClass) return null
  const verifiedAt = await readPortabilityClock(exec)
  if ((await enforceDocumentRead(exec, { ...kernelDeps, now: () => verifiedAt }, { principalUserId: actor.userId,
    organizationId: actor.organizationId, documentId: item.documentId, authenticated: true })).effect !== 'allow') return null
  // Only a reference and class leave this adapter. It never returns a filename,
  // blob/version locator, provider credential, document digest or content bytes.
  return { profile: item.profile, caseId: item.caseId, documentId: item.documentId,
    informationClass: decision.class, contentIncluded: false }
}
