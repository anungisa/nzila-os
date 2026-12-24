import { currentBusinessPredicateProfile, publishedBusinessPredicateProfile } from './business-session-predicate-profile'
import { BRANCH_REPORTING_CUSTODIAN } from './branch-reporting-roles'
import { DOCUMENT_COPY_CUSTODIAN } from './document-copy-roles'
import { EXIT_CLOSURE_EXECUTOR, EXIT_CATALOGUE_READER } from './institution-exit-roles'
/** Explicit additive caller profiles for closed disposition and exit consumers.
 * Frozen installation profiles remain unchanged historical reference inputs. */
import type { CurrentFunctionDescriptor } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import { RETENTION_PRIMARY_EXECUTOR } from './retention-primary-roles'
const names = new Set(['user_management.auth_business_org_authorized', 'user_management.ue_authority_membership_rows', 'public.ue_case_domain_row_current'])
export function retentionPrimaryHelperProfiles(profiles: readonly CurrentFunctionDescriptor[]): CurrentFunctionDescriptor[] {
  return profiles.map(reference => {
    const profile = currentBusinessPredicateProfile(reference)
    if (!names.has(`${profile.schema}.${profile.name}`)) return profile
    if (profile.executeAcl.some(entry => entry.role === RETENTION_PRIMARY_EXECUTOR)) throw Error('RETENTION_PRIMARY_CALLER_ALREADY_IN_REFERENCE_PROFILE')
    const extra = profile.schema==='user_management' && profile.name==='auth_business_org_authorized' ? [{role:EXIT_CLOSURE_EXECUTOR,grantable:false},{role:EXIT_CATALOGUE_READER,grantable:false},{role:DOCUMENT_COPY_CUSTODIAN,grantable:false},{role:BRANCH_REPORTING_CUSTODIAN,grantable:false}] : profile.schema==='public'&&profile.name==='ue_case_domain_row_current'?[{role:DOCUMENT_COPY_CUSTODIAN,grantable:false},{role:EXIT_CLOSURE_EXECUTOR,grantable:false}]:[]
    if(extra.some(entry=>profile.executeAcl.some(existing=>existing.role===entry.role)))throw Error('EXIT_CLOSURE_CALLER_ALREADY_IN_REFERENCE_PROFILE')
    return { ...profile, executeAcl: [...profile.executeAcl, { role: RETENTION_PRIMARY_EXECUTOR, grantable: false },...extra].sort((a,b)=>a.role.localeCompare(b.role)) }
  })
}
/** The same profiles as a frozen forward migration must admit them: before any additive closed executor exists. */
export function originalHelperProfiles(profiles: readonly CurrentFunctionDescriptor[]): CurrentFunctionDescriptor[] {
  return profiles.map(profile => {
    if (!names.has(`${profile.schema}.${profile.name}`)) return profile
    const bare = { ...profile, executeAcl: [] }
    const additive = new Set(retentionPrimaryHelperProfiles([bare])[0].executeAcl.map(entry => entry.role))
    return { ...publishedBusinessPredicateProfile(profile), executeAcl: profile.executeAcl.filter(entry => !additive.has(entry.role)) }
  })
}
