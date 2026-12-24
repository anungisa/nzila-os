/** Frozen forward migrations (0081, 0115) admit the shared authority helpers with the callers that existed when
 * they were written. Later closed executors are additive callers, so a real upgrade reaches those migrations
 * before the executors exist. A component fixture that starts from current source replays that order here:
 * original callers, the frozen migration, then the exact current callers. The organization predicate is replayed the
 * same way: those migrations also met its published SQL-language form. Neither migration check is relaxed. */
import { createHash } from 'node:crypto'
import { compileAuthOrgBindingSql } from '../../../../packages/db/src/auth-storage-authority'
import { PUBLISHED_BUSINESS_PREDICATE_DIGEST } from '../auth/business-session-predicate-profile'
import { retentionPrimaryHelperProfiles } from '../auth/retention-primary-helper-profiles'
import { SUPPORT_GRANT_OLD_FUNCTIONS } from '../auth/support-grant-authority'

const ADDITIVE_CALLERS = retentionPrimaryHelperProfiles(SUPPORT_GRANT_OLD_FUNCTIONS).flatMap(current => {
  const original = SUPPORT_GRANT_OLD_FUNCTIONS.find(fn => fn.signature === current.signature)!
  const roles = current.executeAcl.map(entry => entry.role).filter(role => !original.executeAcl.some(entry => entry.role === role))
  return roles.length ? [{ signature: current.signature, roles }] : []
})
if (ADDITIVE_CALLERS.length !== 3) throw new Error('Exact three shared helper caller extensions required')

const [CURRENT_PREDICATE] = compileAuthOrgBindingSql().match(/CREATE FUNCTION user_management\.auth_business_org_authorized\([^]*?\$auth\$[^]*?\$auth\$;/) ?? []
if (!CURRENT_PREDICATE) throw new Error('Exact current organization predicate source required')
const replacePredicate = CURRENT_PREDICATE.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
const publishedPredicate = replacePredicate.replace('LANGUAGE plpgsql', 'LANGUAGE sql').replace('BEGIN RETURN (WITH', 'WITH').replace('FROM auth_clock); END $auth$', 'FROM auth_clock $auth$')
if (createHash('sha256').update(publishedPredicate.split('$auth$')[1]).digest('hex') !== PUBLISHED_BUSINESS_PREDICATE_DIGEST)
  throw new Error('Exact published organization predicate body required')

export async function restoreOriginalHelperCallers(exec: (sql: string) => Promise<unknown>) {
  for (const { signature, roles } of ADDITIVE_CALLERS) await exec(`REVOKE EXECUTE ON FUNCTION ${signature} FROM ${roles.join(',')}`)
  await exec(publishedPredicate)
}
export async function withOriginalHelperCallers(exec: (sql: string) => Promise<unknown>, frozenMigration: () => Promise<void>) {
  await restoreOriginalHelperCallers(exec)
  await frozenMigration()
  for (const { signature, roles } of ADDITIVE_CALLERS) await exec(`GRANT EXECUTE ON FUNCTION ${signature} TO ${roles.join(',')}`)
  await exec(replacePredicate)
}
