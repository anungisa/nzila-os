/** Frozen forward migrations (0081, 0115) admit the shared authority helpers with the callers that existed when
 * they were written. Later closed executors are additive callers, so a real upgrade reaches those migrations
 * before the executors exist. A component fixture that starts from current source replays that order here:
 * original callers, the frozen migration, then the exact current callers. The organization predicate and the
 * membership reader are replayed the same way: those migrations also met their published SQL-language forms. Neither migration check is relaxed. */
import { createHash } from 'node:crypto'
import { compileAuthOrgBindingSql, parentSessionKey } from '../../../../packages/db/src/auth-storage-authority'
import { compileAuthorityMembershipReaderSql } from '../../lib/authority/store/platform-identity'
import { PUBLISHED_BUSINESS_PREDICATE_DIGEST, PUBLISHED_MEMBERSHIP_READER_DIGEST } from '../auth/session-helper-profiles'
import { retentionPrimaryHelperProfiles } from '../auth/retention-primary-helper-profiles'
import { SUPPORT_GRANT_OLD_FUNCTIONS } from '../auth/support-grant-authority'

const ADDITIVE_CALLERS = retentionPrimaryHelperProfiles(SUPPORT_GRANT_OLD_FUNCTIONS).flatMap(current => {
  const original = SUPPORT_GRANT_OLD_FUNCTIONS.find(fn => fn.signature === current.signature)!
  const roles = current.executeAcl.map(entry => entry.role).filter(role => !original.executeAcl.some(entry => entry.role === role))
  return roles.length ? [{ signature: current.signature, roles }] : []
})
if (ADDITIVE_CALLERS.length !== 3) throw new Error('Exact three shared helper caller extensions required')

const exactly = (text: string, from: string, to: string) => {
  if (text.split(from).length !== 2) throw new Error(`Exact helper source required: ${from}`)
  return text.replace(from, to)
}
/** The current helper from source, as a replacement, and its published SQL-language form, proven by the published digest. */
function helperForms(source: string, name: string, publish: (current: string) => string, digest: string) {
  const [current] = source.match(new RegExp(`CREATE FUNCTION user_management\\.${name}\\([^]*?\\$auth\\$[^]*?\\$auth\\$;`)) ?? []
  if (!current) throw new Error(`Exact current source required: ${name}`)
  const replace = exactly(current, 'CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
  const published = publish(exactly(replace, 'LANGUAGE plpgsql', 'LANGUAGE sql'))
  if (createHash('sha256').update(published.split('$auth$')[1]).digest('hex') !== digest) throw new Error(`Exact published body required: ${name}`)
  return { current: replace, published }
}
const HELPERS = [
  helperForms(compileAuthOrgBindingSql(), 'auth_business_org_authorized', (sql) =>
    [['BEGIN RETURN (WITH', 'WITH'], ['FROM auth_clock); END $auth$', 'FROM auth_clock $auth$'], [`p.session_id=${parentSessionKey('s')}`, "p.session_id::text=s.device_info->>'parentSessionId'"]]
      .reduce((text, [from, to]) => exactly(text, from, to), sql), PUBLISHED_BUSINESS_PREDICATE_DIGEST),
  helperForms(compileAuthorityMembershipReaderSql(), 'ue_authority_membership_rows', (sql) =>
    [['      #variable_conflict use_column\n      BEGIN\n      IF user_management.auth_business_org_authorized(p_org, NULL::text[]) IS NOT TRUE THEN RETURN; END IF;\n      RETURN QUERY SELECT', '      SELECT'],
      ['WHERE m.organization_id = p_org\n', 'WHERE user_management.auth_business_org_authorized(p_org, NULL::text[])\n         AND m.organization_id = p_org\n'],
      ['ANY (p_users);\n      END\n', 'ANY (p_users)\n']]
      .reduce((text, [from, to]) => exactly(text, from, to), sql), PUBLISHED_MEMBERSHIP_READER_DIGEST),
]

export async function restoreOriginalHelperCallers(exec: (sql: string) => Promise<unknown>) {
  for (const { signature, roles } of ADDITIVE_CALLERS) await exec(`REVOKE EXECUTE ON FUNCTION ${signature} FROM ${roles.join(',')}`)
  for (const { published } of HELPERS) await exec(published)
}
export async function withOriginalHelperCallers(exec: (sql: string) => Promise<unknown>, frozenMigration: () => Promise<void>) {
  await restoreOriginalHelperCallers(exec)
  await frozenMigration()
  for (const { signature, roles } of ADDITIVE_CALLERS) await exec(`GRANT EXECUTE ON FUNCTION ${signature} TO ${roles.join(',')}`)
  for (const { current } of HELPERS) await exec(current)
}
