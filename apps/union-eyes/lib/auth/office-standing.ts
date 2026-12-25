/**
 * Office standing: which title a person may exercise now (UEQ-GOV-20).
 *
 * While a member's offices are suspended by an excluded-management appointment, their membership title stays on the canonical
 * membership but opens nothing that needs more than membership. Every place that decides by title asks here, whether it is a route
 * wrapper, a page, a server action or a handler that compares roles itself, so no gate can forget the question.
 *
 * It is asked only of a tenant title above membership: a member has no office to suspend, and a platform administrator is not an
 * officer of the organization. A standing that cannot be read throws; no caller may turn that into permission.
 */
import { currentStateContextEnabled } from './canonical-bootstrap'
import { currentCanonicalRequest } from './canonical-request-scope'
import { getRoleLevel, UserRole } from './roles'
import type { RLSTx } from '@/lib/db/with-rls-context'

export interface TitledActor {
  userId: string
  organizationId: string | null | undefined
  role: string | null | undefined
  isSystemAdmin?: boolean
}

/** One answer per established request: the standing a request starts with is the standing it is decided on. */
const answered = new WeakMap<object, Promise<boolean>>()

export function holdsTitleAboveMembership(actor: Pick<TitledActor, 'role' | 'isSystemAdmin'>): boolean {
  if (!currentStateContextEnabled() || actor.isSystemAdmin === true || !actor.role) return false
  // UserRole.CLERK ranks with membership in the generic guards but is an office of its own, so it is asked too.
  return actor.role !== UserRole.MEMBER && getRoleLevel(actor.role as UserRole) >= getRoleLevel(UserRole.MEMBER)
}

/** True when the actor holds a title above membership and their offices are suspended. */
export async function officesSuspended(actor: TitledActor, tx?: RLSTx): Promise<boolean> {
  const { userId, organizationId } = actor
  if (!organizationId || !holdsTitleAboveMembership(actor)) return false
  const read = async () => {
    const { officeSuspendedIn } = await import('@/lib/governed-matters/office-suspension')
    if (tx) return officeSuspendedIn(tx, organizationId, userId)
    const { withRLSContext } = await import('@/lib/db/with-rls-context')
    return withRLSContext({ organizationId }, (own) => officeSuspendedIn(own, organizationId, userId))
  }
  const request = currentCanonicalRequest()
  if (!request || request.profile.userId !== userId || request.profile.organizationId !== organizationId) return read()
  let answer = answered.get(request)
  if (!answer) {
    answer = read()
    answered.set(request, answer)
    // A read that failed is not an answer: the next question asks again.
    answer.catch(() => answered.delete(request))
  }
  return answer
}

/**
 * For the checks that read the live administrator membership themselves (membership facts, invitations, identity reviews, the voter list)
 * instead of coming through a route wrapper: an administrator whose offices are suspended administers nothing.
 */
export function administrationSuspended(actor: { userId: string; organizationId: string }, tx?: RLSTx): Promise<boolean> {
  return officesSuspended({ ...actor, role: UserRole.ADMIN }, tx)
}

/** The title this person may exercise now: their own, or membership while their offices are suspended. */
export async function exercisableRole<T extends string>(actor: TitledActor & { role: T }, tx?: RLSTx): Promise<T | 'member'> {
  return (await officesSuspended(actor, tx)) ? UserRole.MEMBER : actor.role
}
