import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { instrumentContentHash, readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { loadIssuanceApproval } from '@/lib/authority/store/facts'
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import { readInformationInventory } from '@/lib/retention/information-inventory'
import type { TenantExitActor } from './contract'
import { EXIT_CLOSURE_PLAN_PREFIX, tenantExitClosurePlanSchema, type TenantExitClosurePlanView } from './closure-plan-contract'

export interface ClosureProgrammeBinding {
  id: string; proposedBy: string; approvalRequestId: string; phase: string;
  effectiveAt: string; manifestSha256: string | null
}

const boundaries = { terminationAuthorized: false, residualReconciliationVerified: false,
  disposalAuthorized: false, globalAccountTermination: false } as const
type Refusal = Exclude<TenantExitClosurePlanView['state'], 'adopted'>
const refused = (state: Refusal): TenantExitClosurePlanView => ({ state, ...boundaries })

/** Reads exact current planning authority through the existing tenant/kernel store.
 * This does not authorize access writers. Current cross-plane coverage, proof
 * settlement, residual ownership acceptance and an exact critical execution
 * authorization must be established separately before any access is changed.
 */
export async function readTenantExitClosurePlan(tx: RLSTx, actor: TenantExitActor,
  programme: ClosureProgrammeBinding): Promise<TenantExitClosurePlanView> {
  await requireOperationalAdministrator(tx, actor)
  const exec = drizzleExecutor(tx)
  const history = await readInstrumentHistory(exec, { organizationId: actor.organizationId, kind: 'policy',
    key: EXIT_CLOSURE_PLAN_PREFIX + programme.id })
  const version = history.current
  if (!version) return refused('adoption_required')
  if (!version.approvedAt || !version.approvalRequestId || !version.approvedBy ||
      version.approvedBy === version.authoredBy || instrumentContentHash(version.content) !== version.contentSha256)
    return refused('invalid_authority')
  const parsed = tenantExitClosurePlanSchema.safeParse(version.content)
  if (!parsed.success) return refused('invalid_authority')
  const plan = parsed.data
  if (plan.state === 'revoked') return refused('revoked')
  const now = Date.now(), approvedAt = Date.parse(version.approvedAt), effectiveAt = Date.parse(programme.effectiveAt)
  if (!Number.isFinite(approvedAt) || approvedAt > now || plan.expiresAt <= now ||
      plan.organizationId !== actor.organizationId || plan.programmeId !== programme.id ||
      plan.initiatedBy !== programme.proposedBy) return refused('invalid_authority')
  if (!['authorized', 'exported', 'delivered'].includes(programme.phase) ||
      !programme.manifestSha256 || plan.exportManifestSha256 !== programme.manifestSha256 ||
      !Number.isFinite(effectiveAt) || plan.effectiveAt !== effectiveAt)
    return refused('programme_binding_unavailable')
  const [approval, programmeApproval] = await Promise.all([
    loadIssuanceApproval(exec, actor.organizationId, version.approvalRequestId),
    loadIssuanceApproval(exec, actor.organizationId, programme.approvalRequestId),
  ])
  if (!approval || approval.status !== 'satisfied' || approval.subjectType !== 'instrument_version' || approval.subjectId !== version.id ||
      !approval.approvingLines.includes(version.approvedBy) || approval.approvingLines.includes(version.authoredBy) ||
      approval.approvingLines.includes(plan.initiatedBy) ||
      !programmeApproval || programmeApproval.status !== 'satisfied' || programmeApproval.subjectType !== 'tenant_exit' ||
      programmeApproval.subjectId !== programme.id || new Set(programmeApproval.approvingLines).size < 2 ||
      programmeApproval.approvingLines.includes(programme.proposedBy)) return refused('invalid_authority')
  const inventory = await readInformationInventory(tx, actor)
  if (inventory.state !== 'adopted' || inventory.version.id !== plan.informationInventory.versionId ||
      inventory.version.digest !== plan.informationInventory.contentSha256)
    return refused('information_inventory_unverified')
  return {
    state: 'adopted', ...boundaries, organizationId: actor.organizationId, programmeId: programme.id,
    versionId: version.id, contentSha256: version.contentSha256, effectiveAt: plan.effectiveAt, expiresAt: plan.expiresAt,
    plannedAccessSurfaces: plan.accessSurfaces.map(({ surface, handling }) => ({ surface, handling })),
    residualObligations: plan.residualObligations.map(({ obligationId, kind, responsiblePrincipalId, handling, reviewAt }) =>
      ({ obligationId, kind, responsiblePrincipalId, handling, reviewAt })),
  }
}
