import { and, eq } from 'drizzle-orm'
import { authUsers } from '@nzila/db/schema'
import { authDb, withAuthContext } from '@nzila/platform-auth/auth-execution'
import { getAuthUser } from '@nzila/platform-auth/password'
import { AuthOrgBindingError, type AuthenticatedOrgBinding, type AuthOrgBindingOptions } from '@nzila/platform-auth/org-binding'
import { canonicalMembershipRole } from './canonical-membership-role'
import { withCanonicalOrganizationBinding } from './canonical-organization-selection'
import { currentCanonicalRequest, withCanonicalRequestScope } from './canonical-request-scope'

async function readCanonicalProfile(userId: string) {
  return withAuthContext({ phase: 'identity', userId }, async () => {
    const [user] = await authDb
      .select({
        email: authUsers.email,
        firstName: authUsers.firstName,
        lastName: authUsers.lastName,
        isSystemAdmin: authUsers.isSystemAdmin,
      })
      .from(authUsers)
      .where(
        and(
          eq(authUsers.userId, userId),
          eq(authUsers.isActive, true),
          eq(authUsers.lifecycleState, 'active'),
        ),
      )
      .limit(1)
    if (!user) throw new AuthOrgBindingError('UNAUTHENTICATED')
    return { ...user, isSystemAdmin: user.isSystemAdmin === true }
  })
}

/** The binder has just read this active account; a binding without its profile (an older caller) reads it again. */
async function boundProfile(binding: AuthenticatedOrgBinding) {
  if (!binding.profile || typeof binding.isSystemAdmin !== 'boolean') return readCanonicalProfile(binding.userId)
  return { ...binding.profile, isSystemAdmin: binding.isSystemAdmin }
}

/** The person signed in with a Union Eyes account rather than through an identity provider, or null. */
export async function getCanonicalLocalActor() {
  const actor = await getAuthUser()
  if (!actor) return null
  return {
    ...(await readCanonicalProfile(actor.id)),
    userId: actor.id,
    organizationId: actor.organizationId,
  }
}

export async function getCanonicalOrganizationContext(options: AuthOrgBindingOptions = {}) {
  const established = currentCanonicalRequest(options)
  if (established) return { ...established.profile }
  return withCanonicalOrganizationBinding(options, async (binding) => {
    const profile = await boundProfile(binding)
    const role = canonicalMembershipRole(binding.role, profile.isSystemAdmin)
    return {
      ...profile,
      userId: binding.userId,
      organizationId: binding.organizationId,
      role,
    }
  })
}

/** Keep one live bridge through a short API request, including its transaction commit. */
export async function withCanonicalApiContext<T>(
  operation: () => Promise<T>, options: AuthOrgBindingOptions = {},
): Promise<T> {
  if (currentCanonicalRequest(options)) return operation()
  return withCanonicalOrganizationBinding(options, async (binding) => {
    const profile = await boundProfile(binding)
    return withCanonicalRequestScope(binding, {
      ...profile,
      userId: binding.userId,
      organizationId: binding.organizationId,
      role: canonicalMembershipRole(binding.role, profile.isSystemAdmin),
    }, operation)
  })
}
