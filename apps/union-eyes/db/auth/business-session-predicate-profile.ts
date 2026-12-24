/** The organization predicate was published as a SQL-language function and is PL/pgSQL now, so that a connection keeps
 * its plan. The check, owner, volatility, configuration and signature are unchanged. Frozen programmes admit the
 * published form; everything installed or upgraded today must match the form compiled from source. */
import { createHash } from 'node:crypto'
import { AUTH_BUSINESS_ORG_PREDICATE, compileAuthOrgBindingSql } from '../../../../packages/db/src/auth-storage-authority'
import type { CurrentFunctionDescriptor } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'

const SIGNATURE = `${AUTH_BUSINESS_ORG_PREDICATE}(uuid,text[])`
export const PUBLISHED_BUSINESS_PREDICATE_DIGEST = '67a8eb4ad6807424d80a3d48db30243c7e4e89a08a94a6b3bd92e194694c2f14'
const source = compileAuthOrgBindingSql().match(/CREATE FUNCTION user_management\.auth_business_org_authorized\([^]*?LANGUAGE plpgsql[^]*?AS \$auth\$([^]*?)\$auth\$;/)
if (!source) throw Error('BUSINESS_PREDICATE_CURRENT_SOURCE_REQUIRED')
const currentDigest = createHash('sha256').update(source[1]!).digest('hex')

type Form = Pick<CurrentFunctionDescriptor, 'language' | 'bodyDigest'>
const PUBLISHED: Form = { language: 'sql', bodyDigest: PUBLISHED_BUSINESS_PREDICATE_DIGEST }
const CURRENT: Form = { language: 'plpgsql', bodyDigest: currentDigest }
function translate(profile: CurrentFunctionDescriptor, from: Form, to: Form): CurrentFunctionDescriptor {
  if (profile.signature !== SIGNATURE) return profile
  const matches = (form: Form) => profile.language === form.language && profile.bodyDigest === form.bodyDigest
  if (matches(to)) return profile
  if (!matches(from)) throw Error('BUSINESS_PREDICATE_PROFILE_NEITHER_PUBLISHED_NOR_CURRENT')
  return { ...profile, ...to }
}
export const currentBusinessPredicateProfile = (profile: CurrentFunctionDescriptor) => translate(profile, PUBLISHED, CURRENT)
export const publishedBusinessPredicateProfile = (profile: CurrentFunctionDescriptor) => translate(profile, CURRENT, PUBLISHED)
