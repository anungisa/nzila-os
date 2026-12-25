/**
 * What a screen that shows an inbox needs from a stored notification and from the person's role, for browser code.
 *
 * The writers' side is links.ts: an `actionUrl` is stored as an in-app path without a locale. This is the reader's side.
 */
import { locales } from '@/i18n/config';
import { canAccessDashboardPath, getDashboardExperience } from '@/lib/dashboard/role-experience';
import { isInAppPath } from './links';

/**
 * A stored `actionUrl` as a link for the reader: their locale in front of an in-app path. Null when the stored value is not an in-app path (rows come from
 * several writers, and a value that is anything else is never put in a link). A path that already begins with a locale is kept as it is.
 */
export function localizedActionHref(locale: string, actionUrl: string): string | null {
  if (!isInAppPath(actionUrl)) return null;
  const first = actionUrl.split('/')[1]?.split(/[?#]/)[0] ?? '';
  return (locales as readonly string[]).includes(first) ? actionUrl : `/${locale}${actionUrl}`;
}

/**
 * The page that shows a person their inbox, or null when none of their pages does. A member's unread notices are on their Home. Everyone else has the
 * notifications page: an officer is sent the conversations assigned to them, and an administrator the mandatory notices that could not be delivered. The
 * answer is still read from the dashboard's own policy, so a role the page would send away gets no bell rather than a link that bounces.
 */
export function inboxPathFor(role: string | null | undefined): string | null {
  const experience = getDashboardExperience(role);
  if (experience === 'member') return '/dashboard';
  return canAccessDashboardPath('/dashboard/notifications', experience, false) ? '/dashboard/notifications' : null;
}
