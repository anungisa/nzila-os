/** The one decision on a change to a voting session: every route that updates one asks it, inside the transaction that writes the change. */
import { ApiError } from '@/lib/api/errors'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { sessionGovernanceSchema } from '@/lib/voting/decision-rule'
import { readOpeningFactsIn } from '@/lib/voting/eligibility-resolution'
import { checkSessionOpening, checkSessionUpdate } from '@/lib/voting/session-lifecycle'

export async function requireSessionChange(tx: RLSTx, session: { id: string; status: string; settings: unknown }, changes: Record<string, unknown>): Promise<void> {
  const decision = checkSessionUpdate(session.status, changes)
  if (!decision.ok) throw ApiError.conflict(decision.message, { code: decision.code })
  if (session.status !== 'draft' || changes.status !== 'active') return
  const governance = sessionGovernanceSchema.safeParse(session.settings ?? {})
  const opening = checkSessionOpening({
    conductMethod: governance.success ? governance.data.conduct?.method ?? null : null,
    ...(await readOpeningFactsIn(tx, session.id)),
  })
  if (!opening.ok) throw ApiError.conflict(opening.message, { code: opening.code })
}
