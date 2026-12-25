/**
 * The governed tenant exit (OPS-07; platform 0129). An organization administrator proposes the exit with its reason and effective
 * date; the proposal opens a critical, two-approval request in the authority kernel whose subject is the programme itself, so the
 * institutional decision is the kernel's, never the proposer's. Then, in order, each step guarded by the storage:
 *
 *   authorize      once the kernel request is satisfied;
 *   export         one bounded checkpoint of the current independently adopted institutional capture;
 *   deliver        unavailable with legacy content admission; retained parts may only be integrity-inspected;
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
import { requireOrganizationExportAdmission, PART_MAX_BYTES, type AttachmentReader, type StoredPart } from './organization-export'
import { readOrganizationManifest, verifyOrganizationExportIncrementally } from './organization-export-verification'
import { readTenantExitClosurePlan } from './closure-plan'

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
  z.object({ action: z.literal('capture_institution'), maxParts: z.number().int().min(1).max(10).optional() }).strict(),
  z.object({ action: z.literal('capture_classified'), maxParts: z.number().int().min(1).max(10).optional() }).strict(),
  z.object({ action: z.literal('deliver'), recipient: z.string().trim().min(3).max(500), receiptSha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  z.object({ action: z.literal('revoke_access') }).strict(),
  z.object({ action: z.literal('cancel'), reason: z.string().trim().min(10).max(2000) }).strict(),
])

export interface TenantExitActor { organizationId: string; userId: string }
/** Ends every member's access to the organization through the auth plane; returns how many memberships were live and remain. */
export type MemberAccessRevoker = (organizationId: string, actorUserId: string) => Promise<{ live: number; remaining: number }>
export interface TenantExitPorts { readAttachment?: AttachmentReader | null; secret?: string; maxParts?: number; partMaxRows?: number }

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

async function load(tx: RLSTx, actor: TenantExitActor, id: string, lock: 'update' | 'share' | 'none') {
  const [row] = rows<ProgrammeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_tenant_exit_programmes
    WHERE organization_id = ${actor.organizationId}::uuid AND id = ${id}::uuid
    ${lock === 'update' ? sql`FOR UPDATE` : lock === 'share' ? sql`FOR SHARE` : sql``}`))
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

export async function exportTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, ports: TenantExitPorts = {}): Promise<ProgrammeRow> {
  // The admitted reader acquires the principal/resource fence before programme
  // row locks. This preliminary phase read must not invert that lock order.
  const current = await load(tx, actor, id, 'none')
  if (current.phase !== 'authorized') throw new TenantExitError('wrong_phase')
  // Older programme installations and approval alone never authorize a content
  // read. The institutional reader owns the exact catalogue, column, document,
  // recipient and current-quorum checks; the retired blob-path reader is unused.
  const [installed] = rows<{ available: boolean }>(await tx.execute(sql`SELECT
    to_regprocedure('public.ue_exit_classification_current(uuid,uuid,text)') IS NOT NULL AS available`))
  if (!installed?.available) return requireOrganizationExportAdmission()
  const { admitInstitutionCaptureIn, captureInstitutionBatch } = await import('./institution-capture')
  try {
    await admitInstitutionCaptureIn(tx, actor, id)
    await captureInstitutionBatch(tx, actor, id, { secret: ports.secret, maxParts: ports.maxParts, partMaxRows: ports.partMaxRows })
  } catch (error) {
    if (error instanceof Error && error.message === 'EXIT_INSTITUTION_CLASSIFICATION_REQUIRED') return requireOrganizationExportAdmission()
    throw error
  }
  return load(tx, actor, id, 'share')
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
  const [inventory] = rows<{ count: number }>(await tx.execute(sql`SELECT count(*)::int AS count
    FROM public.ue_tenant_exit_export_parts WHERE organization_id = ${organizationId}::uuid AND programme_id = ${programme.id}::uuid`))
  if (!programme.exported_at && !inventory.count) return null
  const { binding, manifest, contentSha256, receiptSha256 } = await loadExportBinding(tx, organizationId, programme)
  const verification = await verifyOrganizationExportIncrementally(binding, manifest, inventory.count, async sequence => {
    const stored = rows<StoredPart>(await tx.execute(sql`SELECT ${PART_COLUMNS}
      FROM public.ue_tenant_exit_export_parts
      WHERE organization_id = ${organizationId}::uuid AND programme_id = ${programme.id}::uuid AND sequence = ${sequence}
        AND plaintext_bytes BETWEEN 1 AND ${PART_MAX_BYTES} AND octet_length(ciphertext) = plaintext_bytes LIMIT 2`))
    return stored.length === 1 ? stored[0] : null
  }, contentSha256, secret)
  return { verification, contentSha256, receiptSha256 }
}

/** Legacy whole-organization parts are not released on programme administration alone. */
export async function readTenantExitPart(tx: RLSTx, actor: TenantExitActor, id: string, _sequence: number, _secret?: string): Promise<{ sequence: number; relation: string; sha256: string; bytes: Buffer }> {
  const programme = await load(tx, actor, id, 'share')
  if (programme.phase !== 'exported' && programme.phase !== 'delivered') throw new TenantExitError('wrong_phase')
  return requireOrganizationExportAdmission()
}

export async function deliverTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, _input: { recipient: string; receiptSha256: string }, _secret?: string): Promise<ProgrammeRow> {
  const current = await load(tx, actor, id, 'update')
  if (current.phase !== 'exported') throw new TenantExitError('wrong_phase')
  return requireOrganizationExportAdmission()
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

export interface TenantExitEvidence {
  /** The lifecycle events on record for the programme (platform 0142; each is guarded by the storage and audited). */
  events: ReadonlySet<string>
  exported: boolean
  /** The retained parts still reproduce the sealed content digest. */
  contentBound: boolean
}
/**
 * What still blocks the end of access. Each blocker clears only when the row that proves it is on record:
 *   classification     a classified capture ran (`capture_checkpoint`) and the export was sealed from it;
 *   complete export    the recipient's receipt was verified (`transfer_verified`) and the retained parts still match it;
 *   access coverage    every access surface was measured after its end (`termination_verified`);
 *   obligations        the residual obligations were reconciled at closure (`closure_verified`).
 */
export function tenantExitRevocationBlockers({ events, exported, contentBound }: TenantExitEvidence): string[] {
  const proven = {
    export_classification_unavailable: exported && events.has('capture_checkpoint'),
    complete_organization_export_unverified: exported && contentBound && events.has('transfer_verified'),
    organization_access_coverage_unverified: events.has('termination_verified'),
    governed_obligations_unverified: events.has('closure_verified'),
  }
  return Object.entries(proven).filter(([, cleared]) => !cleared).map(([blocker]) => blocker)
}

/**
 * Reconciles the sealed export and reports the tenant-visible access and holds now. It does not confer disposal authority.
 */
export async function verifyTenantExit(tx: RLSTx, actor: TenantExitActor, id: string, secret?: string) {
  const programme = await load(tx, actor, id, 'share')
  const inspected = await inspectExport(tx, actor.organizationId, programme, secret)
  const closurePlan = await readTenantExitClosurePlan(tx, actor, { id: programme.id, proposedBy: programme.proposed_by,
    approvalRequestId: programme.approval_request_id, phase: programme.phase,
    effectiveAt: programme.effective_at, manifestSha256: programme.manifest_sha256 })
  const [residual] = rows<Record<string, number>>(await tx.execute(sql`SELECT
      (SELECT count(*)::int FROM public.ue_integration_sources WHERE organization_id = ${actor.organizationId}::uuid AND status = 'active') AS inbound_sources,
      (SELECT count(*)::int FROM public.ue_integration_source_credentials WHERE organization_id = ${actor.organizationId}::uuid AND status = 'active') AS inbound_credentials,
      (SELECT count(*)::int FROM public.integration_api_keys WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL AND is_active IS NOT FALSE) AS integration_api_keys,
      (SELECT count(*)::int FROM public.integration_credential_bindings WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL) AS credential_bindings,
      (SELECT count(*)::int FROM public.scim_configurations WHERE organization_id = ${actor.organizationId}::uuid AND revoked_at IS NULL) AS scim_configurations,
      (SELECT count(*)::int FROM public.ue_support_access_grants WHERE organization_id = ${actor.organizationId}::uuid AND status = 'approved' AND revoked_at IS NULL AND expires_at > clock_timestamp()) AS support_grants,
      (SELECT count(*)::int FROM public.ue_legal_holds WHERE organization_id = ${actor.organizationId}::uuid AND released_at IS NULL) AS live_holds`))
  const { live_holds: liveHolds, ...tenantPlane } = residual
  // The lifecycle storage is installed separately from the programme; without it there is no evidence, so every blocker stays.
  const [lifecycle] = rows<{ installed: boolean }>(await tx.execute(sql`SELECT to_regclass('public.ue_tenant_exit_lifecycle_events') IS NOT NULL AS installed`))
  const events = !lifecycle.installed ? [] : rows<{ event_type: string }>(await tx.execute(sql`SELECT DISTINCT event_type
      FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id = ${actor.organizationId}::uuid AND programme_id = ${id}::uuid`))
  return {
    programmeId: id,
    phase: programme.phase,
    closurePlan,
    export: inspected
      ? { ...inspected.verification, receiptBound: inspected.verification.contentBound && inspected.receiptSha256 === inspected.contentSha256 }
      : null,
    residualTenantPlaneAccess: tenantPlane,
    unrevocable: UNREVOCABLE_ACCESS_SURFACES,
    liveHolds,
    externalTransferVerified: false,
    revocationBlockers: tenantExitRevocationBlockers({
      events: new Set(events.map((event) => event.event_type)),
      exported: programme.exported_at !== null, contentBound: inspected?.verification.contentBound === true,
    }),
    disposalAuthorizedNow: false,
    deletionExecutedByProduct: false,
  }
}
