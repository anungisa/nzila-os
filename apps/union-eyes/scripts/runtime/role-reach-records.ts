/** What the role-reach census accepts, and why. Each entry is a statement someone can check; one that no longer applies fails the census. */

const COLLECTION = 'Dues collection is outside the product; the page states that and offers nothing else.'
const REWARDS = 'Rewards are not available in this release; the page states that (RewardsUnavailablePage).'
const EXECUTIVE_DEEP_LINK = 'A specialist executive view kept for links already in use; the seven executive destinations are fixed by contract (lib/executive/executive-navigation.ts).'

/** Pages a role may open that nothing in the application leads to. */
export const UNLINKED: readonly { route: string; reason: string }[] = [
  ...['', '/billing-cycles', '/payments', '/reports'].map((page) => ({ route: `/dashboard/admin/dues${page}`, reason: COLLECTION })),
  ...['', '/analytics', '/awards', '/budgets', '/members', '/programs', '/reports', '/shopify'].map((page) => ({ route: `/dashboard/admin/rewards${page}`, reason: REWARDS })),
  { route: '/dashboard/admin/scheduled-reports', reason: 'Scheduled reports are not implemented (their API answers 501); the page states that.' },
  { route: '/dashboard/admin/governance', reason: 'The platform operator’s own share and council records: their API admits only national bodies, which this page does not open for, so nobody is sent here.' },
  { route: '/dashboard/settings/sharing', reason: 'Organization sharing settings are not implemented; the page states that.' },
  { route: '/dashboard/members/new', reason: 'Members are not created directly in this release; the page states that and names the invitation route.' },
  { route: '/dashboard/cba-intelligence', reason: 'Opens only for an organization entitled to it; the page checks the entitlement, which a menu cannot see.' },
  ...['executive-operating-intelligence', 'finance/allocation', 'finance/billing', 'governance-center', 'intelligence', 'outcomes', 'trust'].map((page) => ({ route: `/dashboard/${page}`, reason: EXECUTIVE_DEEP_LINK })),
  { route: '/dashboard/workspace', reason: 'The staff orientation hub was replaced by the seven staff destinations and is kept for links already in use.' },
  { route: '/dashboard/settings/integrations', reason: 'Connections are set up by the platform’s integration manager with the organization, from a link they are given.' },
  { route: '/dashboard/settings/tenant-exit', reason: 'Leaving the service is started by an office holder; a member who is a named approver follows the link in the request.' },
  { route: '/dashboard/settings/institution-exit', reason: 'Leaving the service is started by an office holder; a member who is a named approver follows the link in the request.' },
]

/** Links a page draws only in a state, or for a reader, the census cannot see. */
export const CONDITIONAL: readonly { site: string; target?: string; condition: string }[] = [
  { site: 'components/pilot/pilot-readiness-checklist.tsx', condition: 'A step’s link is drawn only when mayOpen admits its address.' },
  { site: 'app/[locale]/dashboard/admin/page.tsx', target: '/dashboard/structure', condition: 'The hub lists only the entries mayOpen admits.' },
  { site: 'components/union-structure/CommitteeManagement.tsx', target: '/dashboard/committees/[id]', condition: 'The workspace of a committee is offered only when mayOpen admits it.' },
  { site: 'components/members/member-lifecycle-console.tsx', target: '/dashboard/admin/members', condition: 'Drawn only when the server says the caller manages memberships (canManage).' },
  { site: 'app/[locale]/dashboard/claims/new/page.tsx', target: '/dashboard/inbox', condition: 'The return address is the inbox only when canAccessDashboardPath admits it (canReturnToInbox).' },
  { site: 'components/inbox/inbox-console.tsx', target: '/dashboard/messages/staff', condition: 'Followed only from a conversation signal, which the inbox API returns to assignees and triagers.' },
  { site: 'components/health-safety/HealthSafetyWorkflowEntry.tsx', target: '/dashboard/settings/health-safety-intake', condition: 'Drawn only when the server says the caller is an operational administrator (view=entry, eligible).' },
  { site: 'lib/executive/today.ts', target: '/dashboard/finance', condition: 'Named only when the page says the viewer may see finance (canSeeFinance).' },
]
