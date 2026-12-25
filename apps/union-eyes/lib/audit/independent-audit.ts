/**
 * Audit records that must not share the fate of the request that causes them.
 *
 * persistAtomicAudit ties a record to a change: both commit or neither does. Two kinds of record need the opposite.
 *   - An INTENT or an authority that is about to be used: it has to be durable before the effect, whatever the request does afterwards.
 *   - A REFUSAL: the refusal is normally what rolls the request back, so a record inside the request's transaction disappears with it.
 *
 * Inside a request transaction both are written on the system connection, in a transaction of their own, attributed to the acting person
 * and the acting organization. Outside one, the organization's own tenant transaction already commits by itself and is used unchanged.
 */
import { sql } from 'drizzle-orm'
import { getActiveTenantDb } from '@/db/tenant-context-storage'
import { withRLSContext, withSystemContext, type RLSTx } from '@/lib/db/with-rls-context'
import { databaseResultRows } from '@/lib/db/result-rows'
import { afterTransactionSettles } from '@/lib/db/after-transaction'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { logger } from '@/lib/logger'

type AuditEntry = Parameters<typeof persistAtomicAudit>[1] & { organizationId: string }
type Actor = { organizationId: string; userId?: string | null }
type Outcome = 'success' | 'failure'
type AuditWrite = (tx: RLSTx) => Promise<unknown>

/** Another request may hold the organization's chain for the rest of its transaction; past this the record counts as not written. */
const CHAIN_WAIT = '5s'

/**
 * Whether the current request transaction already appended to this organization's audit chain. It then holds the chain until it commits,
 * so a second connection could only wait for the request that is waiting for it.
 */
export async function requestHoldsAuditChain(organizationId: string): Promise<boolean> {
  const active = getActiveTenantDb()
  if (!active) return false
  const [row] = databaseResultRows<{ held: boolean }>(await active.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_locks
       WHERE locktype = 'advisory' AND pid = pg_catalog.pg_backend_pid() AND granted AND objsubid = 1
         AND ((classid::bigint << 32) | objid::bigint) = pg_catalog.hashtextextended(${`audit_logs:${organizationId}`}, 0)
    ) AS held`))
  return row?.held === true
}

const inOwnOrganization = ({ organizationId, userId }: Actor, write: AuditWrite) =>
  withRLSContext(userId ? { organizationId, userId } : { organizationId }, write)

const onOwnConnection = (write: AuditWrite) =>
  withSystemContext(async (tx: RLSTx) => {
    await tx.execute(sql`SELECT set_config('lock_timeout', ${CHAIN_WAIT}, true)`)
    await write(tx)
  })

/** Commits the record now, before anything else in the request happens. Throws when it cannot be written. */
export async function persistIndependentAudit(entry: AuditEntry, outcome: Outcome = 'success'): Promise<void> {
  const { organizationId } = entry
  const write: AuditWrite = (tx) => persistAtomicAudit(tx, entry, outcome)
  if (!getActiveTenantDb()) {
    await inOwnOrganization(entry, write)
    return
  }
  if (await requestHoldsAuditChain(organizationId)) {
    // A programming error, not a runtime condition: an audited change was written in the same transaction before the record that has to
    // precede it. The route has to commit that change first (rlsOrgContext: false) or record the intent earlier.
    throw new Error('AUDIT_RECORD_CANNOT_PRECEDE_AN_UNCOMMITTED_CHANGE')
  }
  await onOwnConnection(write)
}

/**
 * Records a refusal so that it survives the request it refuses. Inside a request transaction it is written as soon as that transaction has
 * ended; a record that then cannot be written is reported in the log and does not turn the refusal into something else.
 */
export async function recordRefusal(actor: Actor, write: AuditWrite, label: string): Promise<void> {
  const queued = afterTransactionSettles(async () => {
    try {
      await onOwnConnection(write)
    } catch (error) {
      logger.error('refusal_audit_not_recorded', { action: label, organizationId: actor.organizationId, error })
    }
  })
  if (!queued) await inOwnOrganization(actor, write)
}

export const persistRefusalAudit = (entry: AuditEntry): Promise<void> =>
  recordRefusal(entry, (tx) => persistAtomicAudit(tx, entry, 'failure'), entry.action)
