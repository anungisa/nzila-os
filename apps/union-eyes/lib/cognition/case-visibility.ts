import { withRLSContext, type RLSTx } from '@/lib/db/with-rls-context'
import { decideCase } from '@/lib/authority/store/route-adapter'

/**
 * The cases, of those named, that the authority kernel lets this person read. A role floor says a steward may use a tool; it does not
 * say the steward holds a given case, so every case a cognition read touches is checked against the same decision the case routes use.
 */
export async function visibleCaseIds(organizationId: string, userId: string, caseIds: readonly string[]): Promise<Set<string>> {
  const unique = [...new Set(caseIds)]
  if (unique.length === 0) return new Set()
  return withRLSContext({ organizationId }, async (tx) => {
    const visible = new Set<string>()
    for (const caseId of unique) if (await mayReadCaseIn(tx, organizationId, userId, caseId)) visible.add(caseId)
    return visible
  })
}

/** The same decision for one case, inside the caller's transaction. A case that may not be read is answered as one that does not exist. */
export async function mayReadCaseIn(tx: RLSTx, organizationId: string, userId: string, caseId: string): Promise<boolean> {
  return (await decideCase(tx, { userId, organizationId, caseId, action: 'case:read_internal' })).effect === 'allow'
}
