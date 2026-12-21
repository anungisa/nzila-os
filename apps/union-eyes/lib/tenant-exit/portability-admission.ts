import { createHash, randomUUID } from 'node:crypto'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor, decideCase, kernelDeps } from '@/lib/authority/store/route-adapter'
import { instrumentContentHash, type InstrumentVersionView } from '@/lib/authority/store/governance-instruments'
import { loadIssuanceApproval } from '@/lib/authority/store/facts'
import { lockAuthorityReadSet, assertAuthorityReadSetScope, type AuthorityReadSetScope } from '@/lib/authority/store/read-lock'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import { readInformationInventory } from '@/lib/retention/information-inventory'
import { INFORMATION_INVENTORY_KEY } from '@/lib/retention/information-inventory-contract'
import type { TenantExitActor } from './contract'
import { EXIT_PORTABILITY_PREFIX, portabilityClassificationSchema, type PortabilityClassification } from './portability-contract'
import { readPortabilityProfileIn, portabilityProfileCommitment } from './portability-profiles'
import type { SealedPart } from './organization-export'
import { readPortabilityClock } from './portability-clock'
import { assertExitPortabilityPrivacyIn, exitPortabilityVersionGuardIn } from '@/db/auth/tenant-exit-portability-privacy'

type Refusal = 'classification_unavailable' | 'classification_invalid' | 'programme_unavailable'
  | 'information_inventory_unverified' | 'recipient_purpose_authority_unavailable' | 'source_adapter_unavailable'
  | 'source_authority_unavailable' | 'source_commitment_changed' | 'admission_context_changed'
export class PortabilityAdmissionError extends Error {
  constructor(readonly code: Refusal) { super('Exit portability admission refused: ' + code) }
}
function refuse(code: Refusal): never { throw new PortabilityAdmissionError(code) }
const boundaries = { organizationComplete: false, institutionalTransferAuthorized: false } as const
declare const admissionBrand: unique symbol
export type PortabilityCaptureAdmission = Readonly<typeof boundaries & {
  [admissionBrand]: true; organizationId: string; programmeId: string; classificationVersionId: string;
  classificationSha256: string; contentCount: number; captureAuthorizedFor: 'requester_copy_only';
}>
interface Context {
  tx: RLSTx; actor: TenantExitActor; exec: SqlExecutor; scope: AuthorityReadSetScope;
  plan: PortabilityClassification; versionId: string; contentSha256: string; used: boolean; phase: 'authorized' | 'exported' | 'delivered';
}
const contexts = new WeakMap<object, Context>()
async function databaseNow(exec: SqlExecutor) {
  try { return (await readPortabilityClock(exec)).getTime() }
  catch { return refuse('classification_invalid') }
}

/** Stabilize the private classification through its canonical/raw writer fence,
 * and the descriptive inventory through its existing key and pending-row locks.
 * The closed pointer guard distinguishes hidden current versions from absence.
 * No whole-estate capture is enabled here.
 */
async function classificationIn(tx: RLSTx, actor: TenantExitActor, programmeId: string, phase: 'authorized' | 'exported' | 'delivered' = 'authorized') {
  await requireOperationalAdministrator(tx, actor)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(programmeId)) refuse('programme_unavailable')
  const exec = drizzleExecutor(tx), key = EXIT_PORTABILITY_PREFIX + programmeId
  await assertExitPortabilityPrivacyIn(exec, key)
  for (const scopedKey of [key, INFORMATION_INVENTORY_KEY].sort()) {
    await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ue_instrument:${actor.organizationId}:policy:${scopedKey}`])
    if (scopedKey === INFORMATION_INVENTORY_KEY) await exec.query(`SELECT id FROM public.ue_governance_instrument_versions
      WHERE organization_id=$1::uuid AND instrument_kind='policy' AND instrument_key=$2 ORDER BY version FOR SHARE`,
    [actor.organizationId, scopedKey])
  }
  const version = (await exec.query<InstrumentVersionView>(`SELECT id::text,version,content,content_sha256 AS "contentSha256",
    authored_by AS "authoredBy",approved_by AS "approvedBy",approved_at::text AS "approvedAt",approval_request_id::text AS "approvalRequestId"
    FROM public.ue_governance_instrument_versions WHERE organization_id=$1::uuid AND instrument_kind='policy' AND instrument_key=$2
      AND approved_at IS NOT NULL AND octet_length(content::text)<=65536 ORDER BY version DESC LIMIT 1`, [actor.organizationId, key])).rows[0] ?? null
  if (!await exitPortabilityVersionGuardIn(exec, actor.organizationId, key,
    version ? { id: version.id, contentSha256: version.contentSha256 } : null, 'current')) refuse('classification_invalid')
  if (!version) refuse('classification_unavailable')
  if (!version.approvedAt || !version.approvalRequestId || !version.approvedBy || version.approvedBy === version.authoredBy ||
      instrumentContentHash(version.content) !== version.contentSha256) refuse('classification_invalid')
  const parsed = portabilityClassificationSchema.safeParse(version.content)
  if (!parsed.success) refuse('classification_invalid')
  const plan = parsed.data, now = await databaseNow(exec), approvedAt = Date.parse(version.approvedAt)
  if (plan.state !== 'active' || plan.organizationId !== actor.organizationId || plan.programmeId !== programmeId ||
      plan.capturePrincipalId !== actor.userId || !Number.isFinite(approvedAt) || approvedAt > now ||
      plan.validFrom > now || plan.expiresAt <= now) refuse('classification_invalid')
  const programmes = (await exec.query<{ id: string; organization_id: string; proposed_by: string; approval_request_id: string; phase: string }>(
    `SELECT id::text,organization_id::text,proposed_by,approval_request_id::text,phase FROM public.ue_tenant_exit_programmes
      WHERE organization_id=$1::uuid AND id=$2::uuid FOR SHARE`, [actor.organizationId, programmeId])).rows
  const programme = programmes[0]
  if (programmes.length !== 1 || programme.organization_id !== actor.organizationId || programme.phase !== phase) refuse('programme_unavailable')
  const approval = await loadIssuanceApproval(exec, actor.organizationId, version.approvalRequestId)
  const programmeApproval = await loadIssuanceApproval(exec, actor.organizationId, programme.approval_request_id)
  if (!approval || approval.status !== 'satisfied' || approval.subjectType !== 'instrument_version' || approval.subjectId !== version.id ||
      !approval.approvingLines.includes(version.approvedBy) || approval.approvingLines.includes(version.authoredBy) ||
      approval.approvingLines.includes(actor.userId) || !programmeApproval || programmeApproval.status !== 'satisfied' ||
      programmeApproval.subjectType !== 'tenant_exit' || programmeApproval.subjectId !== programmeId ||
      new Set(programmeApproval.approvingLines).size < 2 || programmeApproval.approvingLines.includes(programme.proposed_by))
    refuse('classification_invalid')
  const inventory = await readInformationInventory(tx, actor)
  if (inventory.state !== 'adopted' || inventory.version.id !== plan.informationInventory.versionId ||
      inventory.version.digest !== plan.informationInventory.contentSha256) refuse('information_inventory_unverified')
  return { exec, plan, versionId: version.id, contentSha256: version.contentSha256 }
}

/** Governance metadata only. Adopted classification is not live source admission. */
export async function readCurrentPortabilityClassificationIn(tx: RLSTx, actor: TenantExitActor, programmeId: string) {
  const current = await classificationIn(tx, actor, programmeId)
  return { state: 'adopted' as const, ...boundaries, classificationVersionId: current.versionId,
    classificationSha256: current.contentSha256, scope: current.plan.scope, contentCount: current.plan.contents.length,
    currentSourceAuthorityVerified: false as const, captureAuthorized: false as const }
}

async function lockSources(exec: SqlExecutor, actor: TenantExitActor, plan: PortabilityClassification) {
  const census = async () => (await exec.query<{ id: string }>(`SELECT DISTINCT delegator_user_id AS id
    FROM public.ue_authority_delegations WHERE organization_id=$1::uuid AND delegate_user_id=$2
      AND status='active' AND revoked_at IS NULL`, [actor.organizationId, actor.userId])).rows.map(value => value.id)
  const principals = await census()
  const delegation = (await exec.query<{ id: string | null }>("SELECT NULLIF(current_setting('app.authority_delegation_id',true),'') AS id")).rows[0]?.id ?? null
  const scope = await lockAuthorityReadSet(exec, { principalUserId: actor.userId, organizationId: actor.organizationId,
    relatedPrincipalIds: principals, delegationId: delegation, resourceIds: [plan.programmeId,
      ...plan.contents.flatMap(item => [item.caseId, ...('documentId' in item ? [item.documentId] : [])])] })
  if ((await census()).some(id => !principals.includes(id))) refuse('source_authority_unavailable')
  return scope
}

async function requireCaseAuthority(tx: RLSTx, actor: TenantExitActor, caseId: string) {
  const now = await readPortabilityClock(drizzleExecutor(tx))
  for (const action of ['case:export_sealed_evidence', 'case:read_internal'] as const)
    if ((await decideCase(tx, { ...actor, caseId, action }, { ...kernelDeps, now: () => now })).effect !== 'allow') refuse('source_authority_unavailable')
}
async function profileIn(context: Context, index: number) {
  const { exec, actor, scope, plan, tx } = context, item = plan.contents[index]
  await assertAuthorityReadSetScope(exec, scope, { principalUserId: actor.userId, organizationId: actor.organizationId, resourceId: item.caseId })
  if ('documentId' in item) await assertAuthorityReadSetScope(exec, scope, { principalUserId: actor.userId,
    organizationId: actor.organizationId, resourceId: item.documentId })
  await requireCaseAuthority(tx, actor, item.caseId)
  const profile = await readPortabilityProfileIn(tx, actor, item, { exec, scope })
  if (!profile) refuse('source_authority_unavailable')
  const committed = portabilityProfileCommitment(profile)
  if (committed.sha256 !== item.sourceSha256 || committed.bytes.length !== item.sourceBytes) refuse('source_commitment_changed')
  await requireCaseAuthority(tx, actor, item.caseId)
  return profile
}

/** Only the existing actor's own fixed-profile copy is currently admissible.
 * External recipient/purpose authority and provider document bytes require a
 * source-owned adapter; an adopted plan, RLS, inventory or key enrollment cannot
 * substitute for that missing authority.
 */
export async function admitPortabilityCaptureIn(tx: RLSTx, actor: TenantExitActor, programmeId: string, phase: 'authorized' | 'exported' | 'delivered' = 'authorized'): Promise<PortabilityCaptureAdmission> {
  const current = await classificationIn(tx, actor, programmeId, phase)
  const { plan } = current
  if (plan.purpose.mode !== 'requester_copy' || plan.recipient.principalId !== actor.userId ||
      plan.recipient.institutionId !== actor.organizationId || plan.destination.kind !== 'requester_download')
    refuse('recipient_purpose_authority_unavailable')
  if (plan.contents.some(item => item.profile === 'document_bytes_v1')) refuse('source_adapter_unavailable')
  const scope = await lockSources(current.exec, actor, plan)
  for (const caseId of new Set(plan.contents.map(item => item.caseId))) await requireCaseAuthority(tx, actor, caseId)
  const context: Context = { ...current, tx, actor: { ...actor }, scope, used: false, phase }
  for (let index = 0; index < plan.contents.length; index++) await profileIn(context, index)
  if (await databaseNow(current.exec) >= plan.expiresAt) refuse('classification_invalid')
  const admission = Object.freeze({ ...boundaries, organizationId: actor.organizationId, programmeId,
    classificationVersionId: current.versionId, classificationSha256: current.contentSha256,
    contentCount: plan.contents.length, captureAuthorizedFor: 'requester_copy_only' }) as PortabilityCaptureAdmission
  contexts.set(admission, context)
  return admission
}

/** Private capture seam, not an HTTP release or settlement receipt. Consume each
 * bounded part under the same transaction and finish the generator before using
 * its completion digest. No bulk plaintext array, provider IO or ledger write.
 * Existing whole-organization capture/release remains501.
 */
export async function* captureAdmittedPortabilityIn(tx: RLSTx, actor: TenantExitActor, admission: PortabilityCaptureAdmission): AsyncGenerator<SealedPart,
  { contentCount: number; bytes: number; contentSha256: string; organizationComplete: false; institutionalTransferAuthorized: false }> {
  const context = contexts.get(admission)
  if (!context || context.used || context.tx !== tx || context.actor.organizationId !== actor.organizationId ||
      context.actor.userId !== actor.userId) refuse('admission_context_changed')
  context.used = true
  const hash = createHash('sha256')
  let total = 0
  for (let index = 0; index < context.plan.contents.length; index++) {
    await assertAuthorityReadSetScope(context.exec, context.scope, { principalUserId: actor.userId,
      organizationId: actor.organizationId, resourceId: admission.programmeId })
    const current = await classificationIn(tx, actor, admission.programmeId, context.phase)
    if (current.versionId !== context.versionId || current.contentSha256 !== context.contentSha256) refuse('admission_context_changed')
    const profile = await profileIn(context, index)
    if (await databaseNow(context.exec) >= context.plan.expiresAt) refuse('classification_invalid')
    const plaintext = portabilityProfileCommitment({ schema: 'ue.exit-portability-content.v1', ...boundaries,
      organizationId: actor.organizationId, programmeId: admission.programmeId,
      classificationVersionId: context.versionId, classificationSha256: context.contentSha256,
      purpose: context.plan.purpose, recipient: context.plan.recipient, content: profile }).bytes
    hash.update(plaintext); total += plaintext.length
    yield { id: randomUUID(), sequence: index + 1, relation: 'portability:' + context.plan.contents[index].profile + ':' + (index + 1), rows: 1, plaintext }
  }
  // A yielded part is not a completion receipt. Recheck every exact source and
  // its current authority before exposing the terminal aggregate commitment.
  for (let index = 0; index < context.plan.contents.length; index++) await profileIn(context, index)
  const current = await classificationIn(tx, actor, admission.programmeId, context.phase)
  if (current.versionId !== context.versionId || current.contentSha256 !== context.contentSha256) refuse('admission_context_changed')
  await assertAuthorityReadSetScope(context.exec, context.scope, { principalUserId: actor.userId,
    organizationId: actor.organizationId, resourceId: admission.programmeId })
  return { contentCount: context.plan.contents.length, bytes: total, contentSha256: hash.digest('hex'), ...boundaries }
}
