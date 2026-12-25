import { AsyncLocalStorage } from 'node:async_hooks'
import type { Database } from '@nzila/db/client'
import { executeAuthContext, lockInviterAuthority } from '@nzila/db/auth-client'
import { AUTH_EXECUTION_ROLES, authContextSettings, type AuthExecutionContext } from '@nzila/db/auth-storage-authority'
import { authUsers } from '@nzila/db/schema'
import { eq, getTableColumns, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { forgetActorResolutions, withoutActorResolution } from './actor-resolution'

export { registerExternalProviderSessionAuthority, type ExternalProviderSessionReadback } from './external-session-authority'

/**
 * Internal auth-bootstrap executor.
 *
 * Password login and session-cookie validation must resolve identity before
 * app.current_user_id exists, so they cannot use the ordinary tenant runtime
 * connection once auth tables are protected by self-only RLS. Production-like
 * deployments must provide AUTH_DATABASE_URL with dedicated gateway membership.
 * No ordinary or broad system credential fallback is permitted. Calling code
 * establishes an email/token lookup context, and promotes only after validation.
 * This API is server-internal: a userId in request input is never validation.
 */
const execution = new AsyncLocalStorage<{ executor: Database; context: AuthExecutionContext }>()

export async function withAuthContext<T>(context: AuthExecutionContext, callback: () => Promise<T>): Promise<T> {
  if (execution.getStore())
    throw new Error('Nested auth principal scopes are forbidden; resolve credential before promotion')
  try {
    return await executeAuthContext(context, executor =>
      execution.run({ executor, context }, () => withoutActorResolution(callback)))
  } finally {
    // Every phase except the two that read a principal can change sessions, credentials or authority.
    if (context.phase !== 'lookup' && context.phase !== 'identity') forgetActorResolutions()
  }
}

export function hasAuthContext(): boolean {
  return Boolean(execution.getStore())
}

export function getAuthContext(): AuthExecutionContext | undefined {
  return execution.getStore()?.context
}

/**
 * A provider may promote only its exact, freshly resolved principal on this
 * connection. Reuse the already admitted identity role, never a system grant.
 * The lifecycle fence precedes the live read and lasts through COMMIT.
 */
export async function withProviderIdentityAuthContext<T>(
  expected: { userId: string; bindingId: string; verifiedAt: string },
  callback: () => Promise<T>,
): Promise<T> {
  const scope = execution.getStore()
  if (scope?.context.phase !== 'provider') throw new Error('Provider auth context required for identity promotion')
  const [isolation] = await scope.executor.execute(sql`SELECT current_setting('transaction_isolation') AS isolation`)
  if (isolation?.isolation !== 'read committed') throw new Error('Provider identity promotion requires READ COMMITTED')
  await lockInviterAuthority(authDb, expected.userId)
  const [row] = await authDb.execute(sql`SELECT user_management.auth_provider_binding() AS binding`)
  const binding = row?.binding as { id?: string; platformUserId?: string; verifiedAt?: string } | null
  if (binding?.id !== expected.bindingId || binding.platformUserId !== expected.userId ||
      !binding.verifiedAt || binding.verifiedAt !== expected.verifiedAt)
    throw new Error('Verified platform identity binding changed during sign-in')
  const [principal] = await authDb.select({ active: authUsers.isActive, lifecycle: authUsers.lifecycleState })
    .from(authUsers).where(eq(authUsers.userId, expected.userId)).limit(1)
  if (!principal?.active || principal.lifecycle !== 'active') throw new Error('User account is not active')
  const identity: AuthExecutionContext = { phase: 'identity', userId: expected.userId }
  await scope.executor.execute(sql.raw(`SET LOCAL ROLE "${AUTH_EXECUTION_ROLES.identity}"`))
  for (const [key, value] of Object.entries(authContextSettings(identity)))
    await scope.executor.execute(sql`SELECT set_config(${key}, ${value}, true)`)
  const result = await execution.run({ executor: scope.executor, context: identity }, callback)
  // Successful callbacks may be followed by provider work on this same scope.
  // Failed callbacks escape to the enclosing transaction's rollback.
  await scope.executor.execute(sql.raw(`SET LOCAL ROLE "${AUTH_EXECUTION_ROLES.provider}"`))
  for (const [key, value] of Object.entries(authContextSettings(scope.context)))
    await scope.executor.execute(sql`SELECT set_config(${key}, ${value}, true)`)
  return result
}

/** Route-established contexts are checked, never replaced by request user IDs. */
export async function withAuthenticatedAuthContext<T>(userId: string, callback: () => Promise<T>): Promise<T> {
  const current = getAuthContext()
  if (current) {
    if (current.phase !== 'identity' || current.userId !== userId)
      throw new Error('Authenticated auth identity does not match requested user')
    return callback()
  }
  const { auth } = await import('./entra/server')
  // PostgreSQL does not re-read the session for this transaction, so the credential is resolved live here.
  const actor = await withoutActorResolution(auth)
  if (!actor.userId || actor.userId !== userId) throw new Error('Authenticated auth identity required')
  return withAuthContext({ phase: 'identity', userId }, callback)
}

export async function withTenantAuthContext<T>(
  userId: string, organizationId: string, callback: () => Promise<T>,
): Promise<T> {
  const current = getAuthContext()
  if (current?.phase === 'tenant-admin' && current.userId === userId && current.organizationId === organizationId)
    return callback()
  if (current) throw new Error('Tenant auth context mismatch')
  const { auth } = await import('./entra/server')
  // PostgreSQL does not re-read the session for this transaction, so the credential is resolved live here.
  const actor = await withoutActorResolution(auth)
  if (!actor.userId || actor.userId !== userId) throw new Error('Authenticated tenant actor required')
  // Share the lifecycle/revocation lock BEFORE reading live authority. Identity
  // already has self-only user SELECT; tenant-admin deliberately has no user
  // table grant. Promote this one connection only after the locked self-read,
  // keeping the lock through the tenant mutation and its mandatory audit.
  return withAuthContext({ phase: 'identity', userId }, async () => {
    await lockInviterAuthority(authDb, userId)
    const [user] = await authDb.select({ active: authUsers.isActive, lifecycle: authUsers.lifecycleState })
      .from(authUsers).where(eq(authUsers.userId, userId)).limit(1)
    if (!user?.active || user.lifecycle !== 'active')
      throw Object.assign(new Error('Active organization administrator required'), { code: 'AUTH_TENANT_ADMIN_REQUIRED' })
    const scope = execution.getStore()!
    const tenantContext: AuthExecutionContext = { phase: 'tenant-admin', userId, organizationId }
    await scope.executor.execute(sql.raw(`SET LOCAL ROLE "${AUTH_EXECUTION_ROLES.tenantAdmin}"`))
    for (const [key, value] of Object.entries(authContextSettings(tenantContext)))
      await scope.executor.execute(sql`SELECT set_config(${key}, ${value}, true)`)
    return execution.run({ executor: scope.executor, context: tenantContext }, async () => {
      const [membership] = await authDb.execute(sql`SELECT 1 FROM user_management.organization_users
        WHERE user_id=${userId} AND organization_id=${organizationId} AND is_active AND role='admin'`)
      if (!membership)
        throw Object.assign(new Error('Active organization administrator required'), { code: 'AUTH_TENANT_ADMIN_REQUIRED' })
      return callback()
    })
  })
}

export async function checkAuthRequestRateLimit(maxRequests: number): Promise<boolean> {
  const context = getAuthContext()
  if (context?.phase !== 'issuance') throw new Error('Auth issuance context required')
  const scope = context.operation === 'magic-issue' ? context.email.trim().toLowerCase() : context.ipAddress
  if (!scope) return true
  await authDb.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(
    ${`auth:${context.operation}:${scope}`}, 0))`)
  const [row] = await authDb.execute(sql`SELECT user_management.auth_request_count(${context.operation},${scope}) AS count`)
  if (row?.count === null || row?.count === undefined) throw new Error('Auth request rate scope mismatch')
  return Number(row.count) < maxRequests
}

/** Preserve best-effort audit semantics without poisoning the auth transaction. */
export function withAuthSavepoint<T>(callback: () => Promise<T>): Promise<T> {
  const current = execution.getStore()
  if (!current) throw new Error('Auth execution context required')
  return current.executor.transaction(tx => execution.run({ ...current, executor: tx as unknown as Database }, callback))
}

export const authDb = new Proxy({} as Database, {
  get(_target, property) {
    const executor = execution.getStore()?.executor
    if (!executor) throw new Error('Auth execution context required; ordinary/system fallback is forbidden')
    const value = Reflect.get(executor, property)
    return typeof value === 'function' ? value.bind(executor) : value
  },
})

/**
 * Drizzle's regular INSERT includes DEFAULT for every schema column, requiring
 * INSERT authority on all of them. Keep operation-specific column grants real.
 * RETURNING * also demands SELECT on every column, including columns this role
 * must not read. Return the written columns and the primary key only.
 */
export async function insertAuthRow<T extends PgTable>(
  table: T, values: Partial<T['$inferInsert']>,
): Promise<T['$inferSelect'][]> {
  const columns = getTableColumns(table)
  const entries = Object.entries(values).filter(([, value]) => value !== undefined)
  for (const [key] of entries) if (!columns[key]) throw new Error(`Unknown auth insert column ${key}`)
  const names = entries.map(([key]) => sql.identifier(columns[key]!.name))
  const parameters = entries.map(([key, value]) => sql`${value === null ? null : columns[key]!.mapToDriverValue(value)}`)
  const inserted = entries.map(([key]) => columns[key]!)
  const returning = [
    ...inserted,
    ...Object.values(columns).filter((column) => column.primary && !inserted.some((item) => item.name === column.name)),
  ]
  if (returning.length === 0) throw new Error('Auth insert needs a column to return')
  const rows = await authDb.execute(sql`INSERT INTO ${table} (${sql.join(names, sql`,`)})
    VALUES (${sql.join(parameters, sql`,`)}) RETURNING ${sql.join(returning.map((column) => sql.identifier(column.name)), sql`, `)}`)
  const returned = new Set(returning.map((column) => column.name))
  return rows.map(row => Object.fromEntries(Object.entries(columns).flatMap(([key, column]) => {
    if (!returned.has(column.name)) return []
    const value = row[column.name]
    return [[key, value === null || value === undefined ? null : column.mapFromDriverValue(value)]]
  })) as T['$inferSelect'])
}
