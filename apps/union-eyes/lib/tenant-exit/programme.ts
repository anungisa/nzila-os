/**
 * The governed tenant exit (OPS-07; platform 0129). An organization administrator proposes the exit with its reason and effective
 * date; the proposal opens a critical, two-approval request in the authority kernel whose subject is the programme itself, so the
 * institutional decision is the kernel's, never the proposer's. Then, in order, each step guarded by the storage:
 *
 *   authorize      once the kernel request is satisfied;
 *   export         the whole-organization export (organization-export.ts), sealed into parts and bound by its manifest digest;
 *   deliver        on the recipient's receipt, which must equal the digest of the decrypted content in sequence order. The
 *                  manifest discloses only per-part digests, so the receipt is evidence that every part was actually downloaded;
 *   revoke_access  on or after the effective date: ends every tenant-plane access path the product controls (inbound sources and
 *                  their credentials, integration API keys and credential bindings, SCIM, live support grants), then every
 *                  member's access through the auth plane, and records whether disposal is authorized or held by live legal holds.
 *
 * A retried proposal with the same operation id is the same programme; one live programme per organization; cancellable until
 * access is revoked. The product never deletes the organization's records: `disposition_state = 'authorized'` is the recorded
 * authority for a governed deletion carried out outside it, never evidence that deletion happened.
 */
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { openApprovalRequest } from '@/lib/authority/store/mutations'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { buildOrganizationExport, contentDigest, openPart, sealPart, type AttachmentReader, type StoredPart } from './organization-export'

export type TenantExitErrorCode =
  | 'not_found' | 'live_programme_exists' | 'wrong_phase' | 'approval_required' | 'not_effective' | 'receipt_mismatch'
  | 'access_remains' | 'members_remain' | 'part_not_found'
export class TenantExitError extends Error {
  constructor(readonly code: TenantExitErrorCode) { super(`Tenant exit refused: ${code}`) }
}

export const proposeTenantExitInput = z.object({
  operationId: z.guid(),
  reason: z.string().trim().min(10).max(2000),
  effectiveAt: z.string().datetime({ offset: true }),
  namedApproverIds: z.array(z.string().trim().min(1).max(200)).min(2).max(10),
}).strict()
export const tenantExitActionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('authorize') }).strict(),
  z.object({ action: z.literal('export') }).strict(),
  z.object({ action: z.literal('deliver'), recipient: z.string().trim().min(3).max(500), receiptSha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  z.object({ action: z.literal('revoke_access') }).strict(),
  z.object({ action: z.literal('cancel'), reason: z.string().trim().min(10).max(2000) }).strict(),
])

export interface TenantExitActor { organizationId: string; userId: string }
/** Ends every member's access to the organization through the auth plane; returns how many memberships were live and remain. */
export type MemberAccessRevoker = (organizationId: string, actorUserId: string) => Promise<{ live: number; remaining: number }>
export interface TenantExitPorts { readAttachment?: AttachmentReader | null; revokeMembers?: MemberAccessRevoker; secret?: string }

interface ProgrammeRow {
  id: string; operation_id: string; reason: string; effective_at: string; proposed_by: string; approval_request_id: string; phase: string
  authorized_by: string | null; authorized_at: string | null; exported_by: string | null; exported_at: string | null
  manifest: Record<string, unknown> | null; manifest_sha256: string | null; export_parts: number | null
  delivered_by: string | null; delivered_at: string | null; recipient: string | null
  revoked_by: string | null; revoked_at: string | null; revocation: Record<string, unknown> | null; disposition_state: string | null; held_by: string[] | null
  cancelled_by: string | null; cancelled_at: string | null; cancel_reason: string | null; created_at: string
}
const rows = <T>(value: unknown): T[] => (Array.isArray(value) ? value : (value as { rows: T[] }).rows) as T[]
// The content digest is never returned: it is what the recipient's receipt must reproduce.
const COLUMNS = sql`id::text, operation_id::text, reason, effective_at::text, proposed_by, approval_request_id::text, phase,
  authorized_by, authorized_at::text, exported_by, exported_at::text, manifest, manifest_sha256, export_parts,
  delivered_by, delivered_at::text, recipient, revoked_by, revoked_at::text, revocation, disposition_state, held_by::text[],
  cancelled_by, cancelled_at::text, cancel_reason, created_at::text`
const GUARD_CODES: Record<string, TenantExitErrorCode> = {
  UE_TENANT_EXIT_APPROVAL_REQUIRED: 'approval_required',
  UE_TENANT_EXIT_RECEIPT_REFUSED: 'receipt_mismatch',
  UE_TENANT_EXIT_ACCESS_REMAINS: 'access_remains',
  UE_TENANT_EXIT_REVOCATION_REFUSED: 'not_effective',
}

function translate(error: unknown): never {
  const text = `${(error as Error)?.message ?? ''} ${(error as { cause?: { message?: string } })?.cause?.message ?? ''}`
  for (const [marker, code] of Object.entries(GUARD_CODES)) if (text.includes(marker)) throw new TenantExitError(code)
  // The canonical schema renames the one-live-programme index, so a uniqueness refusal is recognized by its relation.
  const cause = (error as { cause?: { code?: string; table?: string; constraint?: string } })?.cause
  if (cause?.code === '23505' && cause.table === 'ue_tenant_exit_programmes' && cause.constraint !== 'ue_tenant_exit_programmes_pkey')
    throw new TenantExitError('live_programme_exists')
  throw error
}

async function audit(tx: RLSTx, actor: TenantExitActor, action: string, id: string, details: Record<string, unknown>) {
  await persistAtomicAudit(tx, { organizationId: actor.organizationId, userId: actor.userId, action: `tenant_exit.${action}`, resourceType: 'ue_tenant_exit_programmes', resourceId: id, details })
}

async function load(tx: RLSTx, actor: TenantExitActor, id: string, lock = false) {
  const [row] = rows<ProgrammeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_tenant_exit_programmes
    WHERE organization_id = ${actor.organizationId}::uuid AND id = ${id}::uuid ${lock ? sql`FOR UPDATE` : sql``}`))
  if (!row) throw new TenantExitError('not_found')
  return row
}

export async function listTenantExits(tx: RLSTx, actor: TenantExitActor) {
  return rows<ProgrammeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_tenant_exit_programmes
    WHERE organization_id = ${actor.organizationId}::uuid ORDER BY created_at DESC LIMIT 50`))
}

export const readTenantExit = (tx: RLSTx, actor: TenantExitActor, id: string) => load(tx, actor, id)

export async function proposeTenantExit(tx: RLSTx, actor: TenantExitActor, supplied: z.infer<typeof proposeTenantExitInput>) {
  const input = proposeTenantExitInput.parse(supplied)
  const [existing] = rows<ProgrammeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_tenant_exit_programmes
    WHERE organization_id = ${actor.organizationId}::uuid AND operation_id = ${input.operationId}::uuid`))
  if (existing) return { programme: existing, replayed: true }
  const id = randomUUID()
  const approvalRequestId = await openApprovalRequest(drizzleExecutor(tx), {
    organizationId: actor.organizationId, subjectType: 'tenant_exit', subjectId: id, proposedBy: actor.userId,
    requiredApprovals: 2, riskClass: 'critical', namedApproverIds: input.namedApproverIds, eligibleCapacities: ['executive'],
  })
  let programme: ProgrammeRow
  try {
    ;[programme] = rows<ProgrammeRow>(await tx.execute(sql`INSERT INTO public.ue_tenant_exit_programmes
      (id, organization_id, operation_id, reason, effective_at, proposed_by, approval_request_id)
      VALUES (${id}::uuid, ${actor.organizationId}::uuid, ${input.operationId}::uuid, ${input.reason}, ${input.effectiveAt}::timestamptz, ${actor.userId}, ${approvalRequestId}::uuid)
      RETURNING ${COLUMNS}`))
  } catch (error) { translate(error) }
  await audit(tx, actor, 'proposed', id, { approvalRequestId, effectiveAt: input.effectiveAt, namedApprovers: input.namedApproverIds.length })
  return { programme, replayed: false }
}

async function step(tx: RLSTx, actor: TenantExitActor, id: string, from: string, assignments: ReturnType<typeof sql>) {
  const current = await load(tx, actor, id, true)
  if (current.phase !== from) throw new TenantExitError('wrong_phase')
  try {
    const [row] = rows<ProgrammeRow>(await tx.execute(sql`UPDATE public.ue_tenant_exit_programmes SET ${assignments}
      WHERE organization_id = ${actor.organizationId}::uuid AND id = ${id}::uuid RETURNING ${COLUMNS}`))
    return row
  } catch (error) { translate(error) }
}

export async function authorizeTenantExit(tx: RLSTx, actor: TenantExitActor, id: string) {
  const row = await step(tx, actor, id, 'proposed', sql`phase = 'authorized', authorized_by = ${actor.userId}, authorized_at = clock_timestamp()`)
  await audit(tx, actor, 'authorized', id, { approvalRequestId: row.approval_request_id })
  return row
}

export async function exportTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, ports: TenantExitPorts = {}) {
  const current = await load(tx, actor, id, true)
  if (current.phase !== 'authorized') throw new TenantExitError('wrong_phase')
  const { parts, manifest } = await buildOrganizationExport(tx, actor.organizationId, id, ports.readAttachment ?? null)
  for (const part of parts) {
    const sealed = sealPart(actor.organizationId, id, part, ports.secret)
    await tx.execute(sql`INSERT INTO public.ue_tenant_exit_export_parts
      (id, organization_id, programme_id, sequence, relation, row_count, plaintext_sha256, plaintext_bytes, nonce, tag, ciphertext)
      VALUES (${part.id}::uuid, ${actor.organizationId}::uuid, ${id}::uuid, ${part.sequence}, ${part.relation}, ${part.rows},
        ${sealed.sha256}, ${sealed.bytes}, ${sealed.nonce}, ${sealed.tag}, ${sealed.ciphertext})`)
  }
  const content = contentDigest(parts.map((p) => p.plaintext))
  const row = await step(tx, actor, id, 'authorized', sql`phase = 'exported', exported_by = ${actor.userId}, exported_at = clock_timestamp(),
    manifest = ${JSON.stringify(manifest)}::jsonb, manifest_sha256 = encode(sha256(convert_to(${JSON.stringify(manifest)}::jsonb::text, 'UTF8')), 'hex'),
    content_sha256 = ${content}, export_parts = ${parts.length}`)
  await audit(tx, actor, 'exported', id, { parts: parts.length, manifestSha256: row.manifest_sha256, gaps: manifest.gaps, organizationComplete: manifest.organizationComplete })
  return row
}

/** One decrypted part, for the recipient; each download is audited. Only while the export awaits or has its receipt. */
export async function readTenantExitPart(tx: RLSTx, actor: TenantExitActor, id: string, sequence: number, secret?: string) {
  const programme = await load(tx, actor, id)
  if (programme.phase !== 'exported' && programme.phase !== 'delivered') throw new TenantExitError('wrong_phase')
  const [part] = rows<StoredPart>(await tx.execute(sql`SELECT id::text, sequence, relation, nonce, tag, ciphertext, plaintext_sha256, plaintext_bytes
    FROM public.ue_tenant_exit_export_parts WHERE organization_id = ${actor.organizationId}::uuid AND programme_id = ${id}::uuid AND sequence = ${sequence}`))
  if (!part) throw new TenantExitError('part_not_found')
  const bytes = openPart(actor.organizationId, id, { ...part, ciphertext: Buffer.from(part.ciphertext) }, secret)
  await audit(tx, actor, 'part_downloaded', id, { sequence, sha256: part.plaintext_sha256 })
  return { sequence: part.sequence, relation: part.relation, sha256: part.plaintext_sha256, bytes }
}

export async function deliverTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, input: { recipient: string; receiptSha256: string }) {
  const row = await step(tx, actor, id, 'exported', sql`phase = 'delivered', delivered_by = ${actor.userId}, delivered_at = clock_timestamp(),
    recipient = ${input.recipient}, receipt_sha256 = ${input.receiptSha256}`)
  await audit(tx, actor, 'delivered', id, { recipient: input.recipient, receiptSha256: input.receiptSha256 })
  return row
}

/** Relations that confer organization access the tenant runtime cannot end; reported, never counted as ended. */
export const UNREVOCABLE_ACCESS_SURFACES = [
  'public.integration_webhooks', 'public.api_access_tokens', 'public.document_access_grants',
  'public.external_document_access_grants', 'public.external_matter_access_grants', 'public.sso_sessions',
] as const

export async function revokeTenantExitAccess(tx: RLSTx, actor: TenantExitActor, id: string, ports: TenantExitPorts = {}) {
  const current = await load(tx, actor, id, true)
  if (current.phase !== 'delivered') throw new TenantExitError('wrong_phase')
  if (new Date(current.effective_at).getTime() > Date.now()) throw new TenantExitError('not_effective')
  if (!ports.revokeMembers) throw new TypeError('Member access revoker required')
  const org = actor.organizationId
  const reason = `Tenant exit ${id}`
  const count = async (statement: ReturnType<typeof sql>) => rows(await tx.execute(statement)).length
  const tenantPlane = {
    inboundSources: await count(sql`UPDATE public.ue_integration_sources SET status = 'revoked', revoked_by = ${actor.userId}, revoked_at = now(), revocation_reason = ${reason}
      WHERE organization_id = ${org}::uuid AND status = 'active' RETURNING id`),
    inboundCredentials: await count(sql`UPDATE public.ue_integration_source_credentials SET status = 'revoked', revoked_by = ${actor.userId}, revoked_at = now()
      WHERE organization_id = ${org}::uuid AND status = 'active' RETURNING id`),
    integrationApiKeys: await count(sql`UPDATE public.integration_api_keys SET is_active = false, revoked_at = now(), revoked_by = ${actor.userId}, updated_at = now()
      WHERE organization_id = ${org}::uuid AND revoked_at IS NULL AND is_active IS NOT FALSE RETURNING id`),
    credentialBindings: await count(sql`UPDATE public.integration_credential_bindings SET status = 'revoked', revoked_at = now(), revoked_by = ${actor.userId}
      WHERE organization_id = ${org}::uuid AND revoked_at IS NULL RETURNING id`),
    scimConfigurations: await count(sql`UPDATE public.scim_configurations SET enabled = false, revoked_at = now(), updated_at = now()
      WHERE organization_id = ${org}::uuid AND revoked_at IS NULL RETURNING id`),
    supportGrants: await count(sql`UPDATE public.ue_support_access_grants SET status = 'revoked', revoked_by = ${actor.userId}
      WHERE organization_id = ${org}::uuid AND status = 'approved' AND revoked_at IS NULL AND expires_at > clock_timestamp() RETURNING id`),
  }
  const holds = rows<{ id: string }>(await tx.execute(sql`SELECT id::text FROM public.ue_legal_holds
    WHERE organization_id = ${org}::uuid AND released_at IS NULL ORDER BY id`)).map((h) => h.id)
  const [{ n: liveMembers }] = rows<{ n: number }>(await tx.execute(sql`SELECT count(*)::int AS n FROM public.organization_members
    WHERE organization_id = ${org}::uuid AND user_id IS NOT NULL`))
  const revocation = { tenantPlane, members: { live: liveMembers, remaining: 0 }, unrevocable: UNREVOCABLE_ACCESS_SURFACES, holdsChecked: holds.length }
  const row = await step(tx, actor, id, 'delivered', sql`phase = 'access_revoked', revoked_by = ${actor.userId}, revoked_at = clock_timestamp(),
    revocation = ${JSON.stringify(revocation)}::jsonb, disposition_state = ${holds.length ? 'held' : 'authorized'},
    held_by = ${holds.length ? `{${holds.join(',')}}` : null}::uuid[]`)
  await audit(tx, actor, 'access_revoked', id, { ...revocation, dispositionState: row.disposition_state, heldBy: holds })
  // Members last: once the acting administrator's own membership ends, the organization's tenant transaction can no longer read
  // or write its rows, so the record above is written first. The auth plane commits separately; if it leaves any membership live,
  // this throws and the tenant transaction (the record and every tenant-plane revocation) rolls back, and the step can be retried.
  const members = await ports.revokeMembers(org, actor.userId)
  if (members.remaining !== 0) throw new TenantExitError('members_remain')
  return row
}

export async function cancelTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, input: { reason: string }) {
  const current = await load(tx, actor, id, true)
  if (!['proposed', 'authorized', 'exported', 'delivered'].includes(current.phase)) throw new TenantExitError('wrong_phase')
  const row = await step(tx, actor, id, current.phase, sql`phase = 'cancelled', cancelled_by = ${actor.userId}, cancelled_at = clock_timestamp(), cancel_reason = ${input.reason}`)
  await audit(tx, actor, 'cancelled', id, { from: current.phase })
  return row
}

/**
 * Post-exit verification: decrypts every part, recomputes each digest, the manifest digest and the content digest, and re-reads the
 * tenant-plane access paths and live holds now. It reports; it does not repair.
 */
export async function verifyTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, secret?: string) {
  const programme = await load(tx, actor, id)
  const [bound] = rows<{ manifest_ok: boolean; content_sha256: string | null }>(await tx.execute(sql`SELECT
      manifest_sha256 IS NOT DISTINCT FROM CASE WHEN manifest IS NULL THEN NULL ELSE encode(sha256(convert_to(manifest::text, 'UTF8')), 'hex') END AS manifest_ok,
      content_sha256 FROM public.ue_tenant_exit_programmes WHERE organization_id = ${actor.organizationId}::uuid AND id = ${id}::uuid`))
  const stored = rows<StoredPart>(await tx.execute(sql`SELECT id::text, sequence, relation, nonce, tag, ciphertext, plaintext_sha256, plaintext_bytes
    FROM public.ue_tenant_exit_export_parts WHERE organization_id = ${actor.organizationId}::uuid AND programme_id = ${id}::uuid ORDER BY sequence`))
  const plaintexts: Buffer[] = []
  let partsVerified = 0
  for (const part of stored) {
    try {
      const bytes = openPart(actor.organizationId, id, { ...part, ciphertext: Buffer.from(part.ciphertext) }, secret)
      if (createHash('sha256').update(bytes).digest('hex') === part.plaintext_sha256) partsVerified++
      plaintexts.push(bytes)
    } catch { /* counted as unverified */ }
  }
  const [residual] = rows<Record<string, number>>(await tx.execute(sql`SELECT
      (SELECT count(*)::int FROM public.ue_integration_sources WHERE organization_id = ${actor.organizationId}::uuid AND status = 'active') AS inbound_sources,
      (SELECT count(*)::int FROM public.ue_integration_source_credentials WHERE organization_id = ${actor.organizationId}::uuid AND status = 'active') AS inbound_credentials,
      (SELECT count(*)::int FROM public.integration_api_keys WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL AND is_active IS NOT FALSE) AS integration_api_keys,
      (SELECT count(*)::int FROM public.integration_credential_bindings WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL) AS credential_bindings,
      (SELECT count(*)::int FROM public.scim_configurations WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL) AS scim_configurations,
      (SELECT count(*)::int FROM public.ue_support_access_grants WHERE organization_id = ${actor.organizationId}::uuid AND status = 'approved' AND revoked_at IS NULL AND expires_at > clock_timestamp()) AS support_grants,
      (SELECT count(*)::int FROM public.ue_legal_holds WHERE organization_id = ${actor.organizationId}::uuid AND released_at IS NULL) AS live_holds`))
  const { live_holds: liveHolds, ...tenantPlane } = residual
  const exported = stored.length > 0
  return {
    programmeId: id,
    phase: programme.phase,
    export: exported
      ? { parts: stored.length, partsVerified, manifestBound: bound.manifest_ok, contentBound: contentDigest(plaintexts) === bound.content_sha256 && partsVerified === stored.length }
      : null,
    residualTenantPlaneAccess: tenantPlane,
    unrevocable: UNREVOCABLE_ACCESS_SURFACES,
    liveHolds,
    disposalAuthorizedNow: programme.phase === 'access_revoked' && liveHolds === 0,
    deletionExecutedByProduct: false,
  }
}
