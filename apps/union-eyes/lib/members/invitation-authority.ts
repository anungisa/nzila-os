/**
 * Who manages an organization's invitations and matching profiles: its live administrator, while their offices are not suspended. Every page and
 * route asks here; the membership reading alone (@nzila/platform-auth) does not know about a suspension.
 */
import { canManageOrganizationInvites } from '@nzila/platform-auth/invites'
import { administrationSuspended } from '@/lib/auth/office-standing'

export async function mayManageInvitations(userId: string, organizationId: string): Promise<boolean> {
  return (await canManageOrganizationInvites(userId, organizationId)) && !(await administrationSuspended({ userId, organizationId }))
}
