import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { sql } from 'drizzle-orm'
import * as schema from './schema'
import { planReuseEnabled, reusePlans } from './plan-reuse'
import { inviterAuthorityLockUserId, lockInviterAuthority } from './auth-inviter-lock'

export { lockInviterAuthority }
import {
  AUTH_EXECUTION_ROLES,
  authContextSettings,
  authExecutionRole,
  type AuthExecutionContext,
} from './auth-storage-authority/execution-boundary'
import type { Database } from './client'

const pools = new Map<string, ReturnType<typeof drizzle<typeof schema>>>()
const connections = new Map<string, ReturnType<typeof postgres>>()

/** Graceful application/test shutdown; never terminates another process's pool. */
export async function closeAuthClients(): Promise<void> {
  await Promise.all([...connections.values()].map(connection => connection.end()))
  pools.clear()
  connections.clear()
}

/**
 * Dedicated credentials only. GUCs are authority only within the auth role;
 * runtime can set identical strings but has neither grants nor membership.
 */
export async function executeAuthContext<T>(
  context: AuthExecutionContext,
  callback: (executor: Database) => Promise<T>,
): Promise<T> {
  const settings = authContextSettings(context)
  const system = ['system', 'lifecycle', 'cleanup', 'mfa-admin'].includes(context.phase)
  const variable = system ? 'AUTH_SYSTEM_DATABASE_URL' : 'AUTH_DATABASE_URL'
  const url = process.env[variable]
  if (!url) throw new Error(`${variable} is required for scoped auth execution; ordinary/system fallback is forbidden`)
  const poolKey = `${variable}:${url}`
  let client = pools.get(poolKey)
  if (!client) {
    const poolVariable = system ? 'AUTH_SYSTEM_DB_POOL_MAX' : 'AUTH_DB_POOL_MAX'
    const poolMax = Number(process.env[poolVariable] ?? '5')
    if (!Number.isSafeInteger(poolMax) || poolMax < 1) {
      throw new Error(`${poolVariable} must be a positive integer`)
    }
    const connection = reusePlans(postgres(url, { max: poolMax, idle_timeout: 30, prepare: planReuseEnabled() }))
    client = drizzle(connection, { schema })
    connections.set(poolKey, connection)
    pools.set(poolKey, client)
  }
  const gateway = system ? AUTH_EXECUTION_ROLES.systemGateway : AUTH_EXECUTION_ROLES.gateway
  const role = authExecutionRole(context)
  return client.transaction(async tx => {
    // The login is checked and the narrower role and selectors are installed in one round trip: this runs several times
    // per request. Nothing is installed for a login that fails the check: PostgreSQL would refuse the role itself, with an
    // error that repeats the selectors. A refused login never reaches the callback. Every selector, including empty values,
    // is installed before the callback. Ownership is read from the login's own recorded dependencies: scanning every relation
    // of the database for one owner cost more than the rest of the check. Only the bootstrap superuser's are not recorded,
    // and rolsuper refuses it.
    const [principal] = await tx.execute(sql`
      WITH login AS MATERIALIZED (SELECT r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole, r.rolinherit, r.rolcanlogin,
        pg_has_role(session_user, ${gateway}, 'MEMBER') AS gateway,
        pg_has_role(session_user, ${system ? AUTH_EXECUTION_ROLES.gateway : AUTH_EXECUTION_ROLES.systemGateway}, 'MEMBER') AS other_gateway,
        EXISTS (SELECT FROM pg_shdepend d JOIN pg_class c ON c.oid=d.objid JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE d.refclassid='pg_authid'::regclass AND d.refobjid=r.oid AND d.deptype='o' AND d.classid='pg_class'::regclass
            AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
            AND n.nspname='user_management' AND c.relowner=r.oid) AS owns_auth
        FROM pg_roles r WHERE r.rolname=session_user)
      SELECT login.*, CASE WHEN gateway AND rolcanlogin AND NOT (other_gateway OR rolsuper OR rolbypassrls OR rolcreatedb
        OR rolcreaterole OR rolinherit OR owns_auth) THEN ARRAY[${sql.join(
          Object.entries({ role, ...settings, lock_timeout: '5s', statement_timeout: '15s' })
            .map(([key, value]) => sql`set_config(${key}, ${value}, true)`),
          sql`, `,
        )}] END AS installed FROM login`)
    if (!principal?.installed || !principal.gateway || principal.other_gateway || principal.rolsuper ||
        principal.rolbypassrls || principal.rolcreatedb || principal.rolcreaterole || principal.rolinherit ||
        !principal.rolcanlogin || principal.owns_auth)
      throw new Error('Unsafe auth database principal: dedicated non-owner gateway membership required')
    const inviter = inviterAuthorityLockUserId(context)
    if (inviter) await lockInviterAuthority(tx, inviter)
    return callback(tx as unknown as Database)
  })
}
