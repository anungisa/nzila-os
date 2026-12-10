/**
 * The governed tenant exit (OPS-07; platform 0129). An organization administrator proposes the exit with its reason and effective
 * date; the proposal opens a critical, two-approval request in the authority kernel whose subject is the programme itself, so the
 * institutional decision is the kernel's, never the proposer's. Then, in order, each step guarded by the storage:
 *
 *   authorize      once the kernel request is satisfied;
 *   export         the whole-organization export (organization-export.ts), sealed into parts and bound by its manifest digest;
 *   deliver        records a content receipt only after reconciling manifest, sealed parts and content digest; it does not
 *                  establish the asserted recipient's identity, external transfer or complete organization coverage;
 *   revoke_access  remains blocked: tenant-visible evidence is not authoritative for export, access or governed obligations.
 *
 * A retried proposal with the same operation id is the same programme; one live programme per organization; cancellable until
 * access is revoked. The product never deletes the organization's records or infers current disposal authority from a historical
 * disposition and an absence of visible holds.
 */
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { openApprovalRequest } from '@/lib/authority/store/mutations'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { buildOrganizationExport, contentDigest, openPart, sealPart, type AttachmentReader, type StoredPart } from './organization-export'
import { partMatchesManifest, readOrganizationManifest, verifyOrganizationExport } from './organization-export-verification'

export type TenantExitErrorCode =
  | 'not_found' | 'live_programme_exists' | 'wrong_phase' | 'approval_required' | 'not_effective' | 'receipt_mismatch'
  | 'access_remains' | 'part_not_found' | 'export_verification_failed' | 'revocation_verification_unavailable'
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
export interface TenantExitPorts { readAttachment?: AttachmentReader | null; secret?: string }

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
  UE_TENANT_EXIT_EXPORT_REFUSED: 'export_verification_failed',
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

async function load(tx: RLSTx, actor: TenantExitActor, id: string, lock: 'update' | 'share') {
  const [row] = rows<ProgrammeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_tenant_exit_programmes
    WHERE organization_id = ${actor.organizationId}::uuid AND id = ${id}::uuid
    ${lock === 'update' ? sql`FOR UPDATE` : sql`FOR SHARE`}`))
  if (!row) throw new TenantExitError('not_found')
  return row
}

export async function listTenantExits(tx: RLSTx, actor: TenantExitActor) {
  return rows<ProgrammeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_tenant_exit_programmes
    WHERE organization_id = ${actor.organizationId}::uuid ORDER BY created_at DESC LIMIT 50`))
}

export const readTenantExit = (tx: RLSTx, actor: TenantExitActor, id: string) => load(tx, actor, id, 'share')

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
  const current = await load(tx, actor, id, 'update')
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
  const current = await load(tx, actor, id, 'update')
  if (current.phase !== 'authorized') throw new TenantExitError('wrong_phase')
  const { parts, manifest } = await buildOrganizationExport(tx, actor.organizationId, current.id, ports.readAttachment ?? null)
  if (!readOrganizationManifest(manifest, { organizationId: actor.organizationId, programmeId: current.id, partCount: parts.length }))
    throw new TenantExitError('export_verification_failed')
  for (const part of parts) {
    const sealed = sealPart(actor.organizationId, current.id, part, ports.secret)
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

const PART_COLUMNS = sql`id::text, sequence, relation, row_count, nonce, tag, ciphertext, plaintext_sha256, plaintext_bytes`

async function loadExportBinding(tx: RLSTx, organizationId: string, programme: ProgrammeRow) {
  const [record] = rows<{ manifest_ok: boolean; content_sha256: string | null; receipt_sha256: string | null }>(
    await tx.execute(sql`SELECT manifest_sha256 = encode(sha256(convert_to(manifest::text, 'UTF8')), 'hex') AS manifest_ok,
      content_sha256, receipt_sha256 FROM public.ue_tenant_exit_programmes
      WHERE organization_id = ${organizationId}::uuid AND id = ${programme.id}::uuid`),
  )
  const binding = { organizationId, programmeId: programme.id, partCount: programme.export_parts }
  return {
    binding,
    manifest: record?.manifest_ok === true ? readOrganizationManifest(programme.manifest, binding) : null,
    contentSha256: record?.content_sha256 ?? null,
    receiptSha256: record?.receipt_sha256 ?? null,
  }
}

async function inspectExport(tx: RLSTx, organizationId: string, programme: ProgrammeRow, secret?: string) {
  const stored = rows<StoredPart>(await tx.execute(sql`SELECT ${PART_COLUMNS}
    FROM public.ue_tenant_exit_export_parts WHERE organization_id = ${organizationId}::uuid AND programme_id = ${programme.id}::uuid ORDER BY sequence`))
  if (!programme.exported_at && !stored.length) return null
  const { binding, manifest, contentSha256, receiptSha256 } = await loadExportBinding(tx, organizationId, programme)
  const verification = verifyOrganizationExport(binding, manifest, stored, contentSha256, secret)
  return { verification, contentSha256, receiptSha256 }
}

/** One decrypted part, released and audited only while the export awaits or has a receipt. */
export async function readTenantExitPart(tx: RLSTx, actor: TenantExitActor, id: string, sequence: number, secret?: string) {
  const programme = await load(tx, actor, id, 'share')
  if (programme.phase !== 'exported' && programme.phase !== 'delivered') throw new TenantExitError('wrong_phase')
  const { manifest } = await loadExportBinding(tx, actor.organizationId, programme)
  if (!manifest) throw new TenantExitError('export_verification_failed')
  const descriptor = manifest.parts[sequence - 1]
  if (!descriptor) throw new TenantExitError('part_not_found')
  const [part] = rows<StoredPart>(await tx.execute(sql`SELECT ${PART_COLUMNS}
    FROM public.ue_tenant_exit_export_parts WHERE organization_id = ${actor.organizationId}::uuid AND programme_id = ${id}::uuid AND sequence = ${sequence}`))
  if (!part || !partMatchesManifest(part, descriptor)) throw new TenantExitError('export_verification_failed')
  let bytes: Buffer
  try {
    bytes = openPart(actor.organizationId, programme.id, part, secret)
  } catch {
    throw new TenantExitError('export_verification_failed')
  }
  await audit(tx, actor, 'part_downloaded', id, { sequence, sha256: part.plaintext_sha256 })
  return { sequence: part.sequence, relation: part.relation, sha256: part.plaintext_sha256, bytes }
}

export async function deliverTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, input: { recipient: string; receiptSha256: string }, secret?: string) {
  const current = await load(tx, actor, id, 'update')
  if (current.phase !== 'exported') throw new TenantExitError('wrong_phase')
  const inspected = await inspectExport(tx, actor.organizationId, current, secret)
  if (!inspected?.verification.contentBound) throw new TenantExitError('export_verification_failed')
  if (input.receiptSha256 !== inspected.contentSha256) throw new TenantExitError('receipt_mismatch')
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

export async function revokeTenantExitAccess(tx: RLSTx, actor: TenantExitActor, id: string): Promise<never> {
  const current = await load(tx, actor, id, 'update')
  if (current.phase !== 'delivered') throw new TenantExitError('wrong_phase')
  if (new Date(current.effective_at).getTime() > Date.now()) throw new TenantExitError('not_effective')
  // Do not start non-atomic member offboarding (or tenant-plane writes) before the missing operator proofs are available.
  throw new TenantExitError('revocation_verification_unavailable')
}

export async function cancelTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, input: { reason: string }) {
  const current = await load(tx, actor, id, 'update')
  if (!['proposed', 'authorized', 'exported', 'delivered'].includes(current.phase)) throw new TenantExitError('wrong_phase')
  const row = await step(tx, actor, id, current.phase, sql`phase = 'cancelled', cancelled_by = ${actor.userId}, cancelled_at = clock_timestamp(), cancel_reason = ${input.reason}`)
  await audit(tx, actor, 'cancelled', id, { from: current.phase })
  return row
}

/**
 * Reconciles the sealed export and reports the tenant-visible access and holds now. It does not confer disposal authority.
 */
export async function verifyTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, secret?: string) {
  const programme = await load(tx, actor, id, 'share')
  const inspected = await inspectExport(tx, actor.organizationId, programme, secret)
  const [residual] = rows<Record<string, number>>(await tx.execute(sql`SELECT
      (SELECT count(*)::int FROM public.ue_integration_sources WHERE organization_id = ${actor.organizationId}::uuid AND status = 'active') AS inbound_sources,
      (SELECT count(*)::int FROM public.ue_integration_source_credentials WHERE organization_id = ${actor.organizationId}::uuid AND status = 'active') AS inbound_credentials,
      (SELECT count(*)::int FROM public.integration_api_keys WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL AND is_active IS NOT FALSE) AS integration_api_keys,
      (SELECT count(*)::int FROM public.integration_credential_bindings WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL) AS credential_bindings,
      (SELECT count(*)::int FROM public.scim_configurations WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL) AS scim_configurations,
      (SELECT count(*)::int FROM public.ue_support_access_grants WHERE organization_id = ${actor.organizationId}::uuid AND status = 'approved' AND revoked_at IS NULL AND expires_at > clock_timestamp()) AS support_grants,
      (SELECT count(*)::int FROM public.ue_legal_holds WHERE organization_id = ${actor.organizationId}::uuid AND released_at IS NULL) AS live_holds`))
  const { live_holds: liveHolds, ...tenantPlane } = residual
  return {
    programmeId: id,
    phase: programme.phase,
    export: inspected
      ? { ...inspected.verification, receiptBound: inspected.verification.contentBound && inspected.receiptSha256 === inspected.contentSha256 }
      : null,
    residualTenantPlaneAccess: tenantPlane,
    unrevocable: UNREVOCABLE_ACCESS_SURFACES,
    liveHolds,
    externalTransferVerified: false,
    revocationBlockers: ['complete_organization_export_unverified', 'organization_access_coverage_unverified', 'governed_obligations_unverified'],
    disposalAuthorizedNow: false,
    deletionExecutedByProduct: false,
  }
}
