/**
 * A screen over every organization, for platform staff.
 *
 * The marker on an account that makes it eligible for platform work is not authority over other organizations. These screens used to open
 * on that marker alone, while the routes beside them asked for the live platform-staff authority (./platform-staff.ts); now both ask the
 * same question. The read is recorded in the transaction that makes it: no record, no figures.
 *
 * What such a screen may show is the platform's own record: the organizations it serves, their commercial terms, the tickets and survey
 * answers they send to the platform, and public reference data. Members, cases and agreements are the unions' content, and a platform
 * title is no standing entitlement to it, not even as a total (lib/queries/platform-stats.ts).
 */
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/api-auth-guard'
import { ApiError } from '@/lib/api/framework'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import type { PlatformCapability } from '@/lib/authority/platform-organization'
import { withSystemContext, type RLSTx } from '@/lib/db/with-rls-context'
import { requirePlatformStaffAuthority } from './platform-staff'

export async function readPlatformPage<T>(
  page: { name: string; capability: PlatformCapability; locale: string },
  read: (tx: RLSTx) => Promise<T>,
): Promise<T> {
  const user = await requireUser()
  const actor = await requirePlatformStaffAuthority({ userId: user.userId, organizationId: user.organizationId }, page.capability).catch((error: unknown) => {
    // The refusal is already on record. A person without the authority goes back to their own dashboard; any other failure is an error.
    if (error instanceof ApiError && error.code === 'FORBIDDEN') return null
    throw error
  })
  if (!actor) redirect(`/${page.locale}/dashboard`)
  return withSystemContext(async (tx) => {
    const result = await read(tx)
    await persistAtomicAudit(tx, {
      userId: actor.userId,
      organizationId: actor.organizationId,
      resourceType: 'platform_page',
      action: `platform_page.${page.name}.read`,
      details: { capability: page.capability },
    })
    return result
  })
}
