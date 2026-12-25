import { ROLE_HIERARCHY } from '@/lib/api-auth-guard'

/**
 * An officer role or above (officer, chief steward, executive, administrator, ...): reactivating one restores privileged office.
 * A role the hierarchy does not know is treated as privileged, so an unrecognised title fails closed.
 */
export function isPrivilegedRole(role: string | null): boolean {
  const rank = ROLE_HIERARCHY[(role ?? '') as keyof typeof ROLE_HIERARCHY] as number | undefined
  return rank === undefined || rank >= ROLE_HIERARCHY.officer
}
