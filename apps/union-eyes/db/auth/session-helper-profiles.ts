/** Two shared session helpers were published as SQL-language functions and are PL/pgSQL now, so that a connection keeps
 * their plan: the organization predicate and the membership reader. What they check and return, their owner, volatility,
 * configuration and signature are unchanged. Frozen programmes admit the published form; everything installed or
 * upgraded today must match the form compiled from source. */
import { createHash } from 'node:crypto'
import { AUTH_BUSINESS_ORG_PREDICATE, compileAuthOrgBindingSql } from '../../../../packages/db/src/auth-storage-authority'
import type { CurrentFunctionDescriptor } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import { compileAuthorityMembershipReaderSql } from '../../lib/authority/store/platform-identity'

export const PUBLISHED_BUSINESS_PREDICATE_DIGEST = '67a8eb4ad6807424d80a3d48db30243c7e4e89a08a94a6b3bd92e194694c2f14'
export const PUBLISHED_MEMBERSHIP_READER_DIGEST = 'f7343c94d02090e677c46e5911adf1a157aa6e8e1b44f6387d543efd0bd51ce4'

type Form = Pick<CurrentFunctionDescriptor, 'language' | 'bodyDigest'>
function currentForm(source: string, name: string): Form {
  const body = source.match(new RegExp(`CREATE FUNCTION user_management\\.${name}\\([^]*?LANGUAGE plpgsql[^]*?AS \\$auth\\$([^]*?)\\$auth\\$;`))?.[1]
  if (!body) throw Error(`SESSION_HELPER_CURRENT_SOURCE_REQUIRED:${name}`)
  return { language: 'plpgsql', bodyDigest: createHash('sha256').update(body).digest('hex') }
}
const FORMS: Readonly<Record<string, { published: Form; current: Form }>> = {
  [`${AUTH_BUSINESS_ORG_PREDICATE}(uuid,text[])`]: {
    published: { language: 'sql', bodyDigest: PUBLISHED_BUSINESS_PREDICATE_DIGEST },
    current: currentForm(compileAuthOrgBindingSql(), 'auth_business_org_authorized'),
  },
  'user_management.ue_authority_membership_rows(uuid,text[])': {
    published: { language: 'sql', bodyDigest: PUBLISHED_MEMBERSHIP_READER_DIGEST },
    current: currentForm(compileAuthorityMembershipReaderSql(), 'ue_authority_membership_rows'),
  },
}
function translate(profile: CurrentFunctionDescriptor, from: 'published' | 'current', to: 'published' | 'current'): CurrentFunctionDescriptor {
  const forms = FORMS[profile.signature]
  if (!forms) return profile
  const matches = (form: Form) => profile.language === form.language && profile.bodyDigest === form.bodyDigest
  if (matches(forms[to])) return profile
  if (!matches(forms[from])) throw Error(`SESSION_HELPER_PROFILE_NEITHER_PUBLISHED_NOR_CURRENT:${profile.name}`)
  return { ...profile, ...forms[to] }
}
export const currentSessionHelperProfile = (profile: CurrentFunctionDescriptor) => translate(profile, 'published', 'current')
export const publishedSessionHelperProfile = (profile: CurrentFunctionDescriptor) => translate(profile, 'current', 'published')
