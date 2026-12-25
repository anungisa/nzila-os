import type { UE_TEST_USERS } from '../../tests/fixtures/test-users';

/** A record the suite needs before the page about it can be opened. */
export type RecordKind = 'claim' | 'grievance' | 'incident' | 'committee' | 'negotiation' | 'invoice' | 'migration' | 'member' | 'organization';

export interface ReachedPage {
  route: string;
  /** A signed-in fixture person whose role reaches the page by clicking. */
  user: keyof typeof UE_TEST_USERS;
  record?: RecordKind;
  /** Pages only platform staff open: the suite makes `user` one for its duration, because no customer membership can carry that standing. */
  role?: 'app_owner';
  /** The page is closed while an organization is in its pilot, which every local runtime says it is. */
  afterPilot?: true;
}

const pages = (user: ReachedPage['user'], routes: Array<string | [string, RecordKind]>, over: Pick<ReachedPage, 'role' | 'afterPilot'> = {}): ReachedPage[] =>
  routes.map((entry) => (typeof entry === 'string' ? { route: `/dashboard${entry}`, user, ...over } : { route: `/dashboard${entry[0]}`, user, record: entry[1], ...over }));

/**
 * Every dashboard page some role reaches by clicking, once each, with one person who reaches it. scripts/__tests__/role-reach-census.test.ts holds this list
 * equal to the role-reach census: a new reachable page fails there until it is added here.
 */
export const REACHED_PAGES: readonly ReachedPage[] = [
  ...pages('memberPrimary', [
    '', '/claims', ['/claims/[id]', 'claim'], '/claims/new', '/claims/workaid', '/documents', '/documents/portal', '/health-safety/incidents/new', '/help', '/matters', '/messages',
    '/notifications', '/preferences', '/privacy', '/privacy/equity', '/profile', '/settings/communications', '/settings/representation', '/union',
    '/union/reviews', '/voting',
  ]),
  ...pages('stewardPrimary', [
    '/clause-library', '/correspondence', '/grievances', ['/grievances/[id]', 'grievance'], '/health-safety/incidents', ['/health-safety/incidents/[id]', 'incident'], '/inbox', '/members',
    ['/members/[id]', 'member'], '/messages/staff', '/priorities', '/workbench', '/workbench/workaid',
  ]),
  ...pages('officerPrimary', [
    '/bargaining', ['/bargaining/negotiations/[id]', 'negotiation'], '/bargaining/new', '/committees', ['/committees/[id]', 'committee'], '/continuity-intelligence', '/executive', '/governance',
    '/governance/authority', '/governance/reviews', '/leadership', '/privacy/equity/monitoring', '/voting/administration',
  ]),
  ...pages('financePreparer', ['/finance', '/finance/exports', '/finance/invoices', ['/finance/invoices/[id]', 'invoice'], '/finance/remittances']),
  ...pages('adminPrimary', [
    '/admin/duplicates', '/admin/knowledge-sources', '/admin/member-identity-reviews', '/admin/members', '/admin/migrations', ['/admin/migrations/[id]', 'migration'],
    '/admin/onboarding', '/admin/organizations', ['/admin/organizations/[id]', 'organization'], ['/admin/organizations/[id]/edit', 'organization'], '/admin/organizations/new',
    '/admin/representation-protocol', '/admin/triage', '/audits', '/operations/controls', '/settings', '/settings/data-sharing', '/settings/health-safety-intake', '/settings/institution-exit', '/settings/tenant-exit', '/structure',
  ]),
  ...pages('adminPrimary', ['/admin/ai-usage'], { afterPilot: true }),
  ...pages('assuranceAuditor', ['/admin', '/admin/contact-messages', '/admin/pilots', '/integrations', '/operations', '/security', '/settings/integrations'], { role: 'app_owner' }),
  ...pages('federationExecutive', ['/trust']),
];
