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

/** An office of the organization, as opposed to an office mandate limited to named cases or reviews. */
const WHOLE_OFFICE = (alias: string) => `COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(${alias}.scope->'resourceIds') = 'array' THEN ${alias}.scope->'resourceIds' END), 0) = 0`

/** GOV-09: a vacant office is filled only under a declared vacancy whose nominee is the successor. Read as the caller, a party to it. */
export async function declaredVacancyRefusal(exec: SqlExecutor, organizationId: string, matterId: string, successorUserId: string): Promise<LinkedRefusal | null> {
  // Two successors offered at the same moment: the second waits here and then sees the first.
  await exec.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`office-vacancy:${matterId}`])
  const { rows } = await exec.query<{ declared: string | null; nominated: boolean; installed: boolean; filled: boolean }>(
    `SELECT (SELECT a.payload->>'outcome' FROM public.ue_governed_matter_acts a WHERE a.matter_id = m.id AND a.act = 'vacancy_declared' ORDER BY a.revision DESC LIMIT 1) AS declared,
            EXISTS (SELECT FROM public.ue_governed_matter_acts a WHERE a.matter_id = m.id AND a.act = 'nomination_recorded' AND a.payload->>'nomineeUserId' = $3) AS nominated,
            EXISTS (SELECT FROM public.ue_governed_matter_acts a WHERE a.matter_id = m.id AND a.act = 'successor_installed') AS installed,
            -- An office issued to any nominee since the declaration used the vacancy, whether or not the record already says so, and even if it has ended since.
            EXISTS (SELECT FROM public.ue_governed_matter_acts d JOIN public.ue_governed_matter_acts n ON n.matter_id = d.matter_id AND n.act = 'nomination_recorded'
                      JOIN public.ue_authority_mandates o ON o.organization_id = m.organization_id AND o.principal_user_id = n.payload->>'nomineeUserId'
                     WHERE d.matter_id = m.id AND d.act = 'vacancy_declared' AND o.kind = 'executive_office' AND ${WHOLE_OFFICE('o')} AND o.created_at >= d.recorded_at) AS filled
       FROM public.ue_governed_matters m WHERE m.organization_id = $1::uuid AND m.id = $2::uuid AND m.matter_type = 'office_vacancy'`,
    [organizationId, matterId, successorUserId],
  )
  const vacancy = rows[0]
  if (!vacancy || vacancy.declared !== 'declared' || vacancy.installed)
    return 'VACANCY_NOT_DECLARED'
  if (vacancy.filled) return 'VACANCY_ALREADY_FILLED'
  return vacancy.nominated ? null : 'SUCCESSOR_NOT_NOMINATED'
}

/**
 * GOV-09: whether a new office mandate would put someone in an office its holder has left. That is the office held under the same instrument by
 * another person whose mandate has ended, who holds no office now, and whom nobody has followed since. A first holder, a renewal for the same
 * person and a mandate for named cases only are not successions.
 */
export async function officeWasVacated(exec: SqlExecutor, organizationId: string, holderUserId: string, sourceInstrument: string): Promise<boolean> {
  const live = (alias: string) => `${alias}.revoked_at IS NULL AND ${alias}.status IN ('active','suspended') AND (${alias}.expires_at IS NULL OR ${alias}.expires_at > now())`
  const { rows } = await exec.query(
    `SELECT 1 FROM public.ue_authority_mandates left_office
      WHERE left_office.organization_id = $1::uuid AND left_office.kind = 'executive_office' AND left_office.source_instrument = $2
        AND left_office.principal_user_id <> $3 AND ${WHOLE_OFFICE('left_office')} AND NOT (${live('left_office')})
        AND NOT EXISTS (SELECT FROM public.ue_authority_mandates o WHERE o.organization_id = left_office.organization_id AND o.kind = 'executive_office'
              AND ${WHOLE_OFFICE('o')} AND ((o.principal_user_id = left_office.principal_user_id AND ${live('o')})
                OR (o.source_instrument = left_office.source_instrument AND o.principal_user_id <> left_office.principal_user_id
                    AND o.created_at >= COALESCE(left_office.revoked_at, left_office.expires_at))))
      LIMIT 1`,
    [organizationId, sourceInstrument, holderUserId],
  )
  return rows.length > 0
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
