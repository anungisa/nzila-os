import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { instrumentContentHash, readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { loadIssuanceApproval } from '@/lib/authority/store/facts'
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import type { OperationalActor } from '@/lib/operations/control-contract'
import { INFORMATION_INVENTORY_KEY, informationInventorySchema } from './information-inventory-contract'

/** Adopted documentary inventory; it grants no content export, disclosure, deletion or transfer authority.
 * Evidence references are institutional declarations. This read performs no provider/copy existence verification.
 */
export async function readInformationInventory(tx: RLSTx, actor: OperationalActor) {
  await requireOperationalAdministrator(tx, actor)
  const exec = drizzleExecutor(tx)
  const history = await readInstrumentHistory(exec, { organizationId: actor.organizationId, kind: 'policy', key: INFORMATION_INVENTORY_KEY })
  const version = history.current
  const unavailable = { state: 'adoption_required' as const, inventory: null, externalCopiesVerified: false as const, exportAuthorized: false as const }
  if (!version || !version.approvalRequestId || !version.approvedBy || version.approvedBy === version.authoredBy) return unavailable
  const parsed = informationInventorySchema.safeParse(version.content)
  if (!parsed.success || parsed.data.organizationId !== actor.organizationId || instrumentContentHash(version.content) !== version.contentSha256) return unavailable
  const approval = await loadIssuanceApproval(exec, actor.organizationId, version.approvalRequestId)
  if (!approval || approval.status !== 'satisfied' || approval.subjectType !== 'instrument_version' || approval.subjectId !== version.id ||
    !approval.approvingLines.includes(version.approvedBy) || approval.approvingLines.includes(version.authoredBy)) return unavailable
  return { state: 'adopted' as const, inventory: parsed.data, version: { id: version.id, number: version.version, digest: version.contentSha256 },
    externalCopiesVerified: false as const, exportAuthorized: false as const }
}
