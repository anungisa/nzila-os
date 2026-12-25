import { sql } from 'drizzle-orm'
/** One exact organization session-denial statement shared by the authenticated
 * member primitive and the transaction-bound institution closure executor.
 * Global identity sessions and other organizations are outside its predicate.
 */
const prefix='UPDATE user_management.user_sessions SET is_active=false WHERE user_id='
const middle=' AND organization_id='
const suffix='::uuid AND is_active IS NOT FALSE'
export const organizationSessionDenialStatement=(userId:string,organizationId:string)=>sql`${sql.raw(prefix)}${userId}${sql.raw(middle)}${organizationId}${sql.raw(suffix)}`
/** Compiler-only PL/pgSQL variable references, never a request expression. */
export function organizationSessionDenialSourceSql(userVariable:string,organizationVariable:string){
 if(!/^[a-z_]+$/.test(userVariable)||!/^[a-z_]+$/.test(organizationVariable))throw Error('AUTH_DENIAL_SOURCE_VARIABLE_REQUIRED')
 return prefix+userVariable+middle+organizationVariable+suffix
}
