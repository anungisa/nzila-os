/**
 * The records outside the matter that some acts name: a kernel delegation, an office mandate, an equity monitoring grant, a
 * declared vacancy. A matter never takes such a reference on trust, and never confers anything by writing one down: each is
 * read in the act's own tenant transaction, and a reference that does not hold refuses the act.
 */
import { assessDelegation, assessMandate } from '@/lib/authority/common'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { loadHolderMandates, mapDelegation } from '@/lib/authority/store/facts'

const DAY_MS = 86_400_000
export const EQUITY_MONITORING_PURPOSE = 'equity_aggregate_monitoring'

/** A code of refusal-words.ts, which holds the sentence in both languages. */
export type LinkedRefusal = string

async function delegationById(exec: SqlExecutor, organizationId: string, id: string) {
  const { rows } = await exec.query<Record<string, unknown>>(
    `SELECT d.*, (SELECT a.accepted_at FROM public.ue_authority_acceptances a
        WHERE a.organization_id = d.organization_id AND a.instrument_type = 'delegation' AND a.instrument_id = d.id) AS accepted_at
       FROM public.ue_authority_delegations d WHERE d.organization_id = $1::uuid AND d.id = $2::uuid`,
    [organizationId, id],
  )
  return rows.length === 1 ? mapDelegation(rows[0]) : null
}

const live = (d: Awaited<ReturnType<typeof delegationById>>, organizationId: string, now: Date) =>
  Boolean(d && d.status === 'active' && !d.revokedAt && d.acceptedAt && assessDelegation(d, organizationId, now).effective)

/** GOV-13: a committee holds a kernel power only through a delegation its own member accepted, which ends with the term. */
export async function committeeDelegationRefusal(
  exec: SqlExecutor,
  organizationId: string,
  input: { delegationId: string; powers: readonly string[]; committeeUserIds: readonly string[]; termEndsDay: string },
  now = new Date(),
): Promise<LinkedRefusal | null> {
  const delegation = await delegationById(exec, organizationId, input.delegationId)
  if (!delegation || !live(delegation, organizationId, now))
    return 'DELEGATION_NOT_LIVE'
  if (!input.committeeUserIds.includes(delegation.delegateUserId))
    return 'DELEGATE_NOT_ON_COMMITTEE'
  if (input.powers.some((power) => !delegation.actions.includes(power)))
    return 'POWER_NOT_DELEGATED'
  if (!delegation.expiresAt || delegation.expiresAt.getTime() > Date.parse(`${input.termEndsDay}T00:00:00Z`) + DAY_MS)
    return 'DELEGATION_OUTLIVES_TERM'
  return null
}

/** A committee is closed only once the powers delegated to it have ended. */
export async function committeePowersStillLive(exec: SqlExecutor, organizationId: string, delegationIds: readonly string[], now = new Date()): Promise<boolean> {
  for (const id of new Set(delegationIds)) if (live(await delegationById(exec, organizationId, id), organizationId, now)) return true
  return false
}

/** GOV-09: the installed successor holds the office itself: their own accepted office mandate, issued after the declaration. */
export async function installedSuccessorRefusal(
  exec: SqlExecutor,
  organizationId: string,
  input: { mandateId: string; successorUserId: string; declaredAt: string },
  now = new Date(),
): Promise<LinkedRefusal | null> {
  const mandate = (await loadHolderMandates(exec, organizationId, input.successorUserId)).find((m) => m.id === input.mandateId)
  if (!mandate || mandate.kind !== 'executive_office' || !assessMandate(mandate, organizationId, now).effective)
    return 'SUCCESSOR_NOT_INSTALLED'
  const { rows } = await exec.query<{ after: boolean }>(
    `SELECT created_at >= $3::timestamptz AS after FROM public.ue_authority_mandates WHERE organization_id = $1::uuid AND id = $2::uuid`,
    [organizationId, input.mandateId, input.declaredAt],
  )
  return rows[0]?.after === true ? null : 'OFFICE_PREDATES_VACANCY'
}

/** GOV-09: a vacant office is filled only under a declared vacancy whose nominee is the successor. Read as the caller, a party to it. */
export async function declaredVacancyRefusal(exec: SqlExecutor, organizationId: string, matterId: string, successorUserId: string): Promise<LinkedRefusal | null> {
  const { rows } = await exec.query<{ declared: string | null; nominated: boolean; installed: boolean }>(
    `SELECT (SELECT a.payload->>'outcome' FROM public.ue_governed_matter_acts a WHERE a.matter_id = m.id AND a.act = 'vacancy_declared' ORDER BY a.revision DESC LIMIT 1) AS declared,
            EXISTS (SELECT FROM public.ue_governed_matter_acts a WHERE a.matter_id = m.id AND a.act = 'nomination_recorded' AND a.payload->>'nomineeUserId' = $3) AS nominated,
            EXISTS (SELECT FROM public.ue_governed_matter_acts a WHERE a.matter_id = m.id AND a.act = 'successor_installed') AS installed
       FROM public.ue_governed_matters m WHERE m.organization_id = $1::uuid AND m.id = $2::uuid AND m.matter_type = 'office_vacancy'`,
    [organizationId, matterId, successorUserId],
  )
  const vacancy = rows[0]
  if (!vacancy || vacancy.declared !== 'declared' || vacancy.installed)
    return 'VACANCY_NOT_DECLARED'
  return vacancy.nominated ? null : 'SUCCESSOR_NOT_NOMINATED'
}

/** GOV-10: the board reviews a monitoring grant that exists. */
export async function equityGrantIsLive(exec: SqlExecutor, organizationId: string, grantId: string): Promise<boolean> {
  const { rows } = await exec.query(
    `SELECT id FROM public.equity_disclosure_grants WHERE organization_id = $1::uuid AND id = $2::uuid AND purpose = $3 AND revoked_at IS NULL AND expires_at > now()`,
    [organizationId, grantId, EQUITY_MONITORING_PURPOSE],
  )
  return rows.length === 1
}

/** Ends the grant a board decision revokes. Returns who held it, or null when it had already ended. */
export async function endEquityGrant(exec: SqlExecutor, organizationId: string, grantId: string): Promise<string | null> {
  const { rows } = await exec.query<{ grantee_user_id: string }>(
    `UPDATE public.equity_disclosure_grants SET revoked_at = now() WHERE organization_id = $1::uuid AND id = $2::uuid AND revoked_at IS NULL RETURNING grantee_user_id`,
    [organizationId, grantId],
  )
  return rows[0]?.grantee_user_id ?? null
}
