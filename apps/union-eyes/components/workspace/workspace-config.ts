/**
 * Union Eyes Workspace — canonical configuration.
 *
 * Single source of truth for the seven workspace tabs (Club360-style pattern).
 * Mirrors docs/workspace/UNION_EYES_TAB_SCHEMA.md — keep both in sync.
 *
 * A tab has no Current State or Required Actions section: the hub reads no figure and no work item, and a section that could only say so is not drawn. Add one back
 * together with the source it reads.
 *
 * Doctrine: docs/workspace/UNION_EYES_WORKSPACE_DOCTRINE.md
 */

export const WORKSPACE_ID = "union-eyes" as const;

export type WorkspaceTabId =
  | "overview"
  | "case-operations"
  | "members"
  | "governance"
  | "continuity"
  | "financial"
  | "documents";

/**
 * Client-emittable workspace telemetry events. These are the ONLY events the
 * client emitter and the telemetry endpoint accept. See
 * UNION_EYES_TELEMETRY_SCHEMA.md.
 */
export const WORKSPACE_CLIENT_TELEMETRY_EVENTS = [
  "workspace.view",
  "tab.view",
  "deep_work.clicked",
  "legacy_page.visited",
] as const;

/**
 * Derived-only events. These are NEVER emitted by the client — they are
 * computed server-side / analytically from repeated client events. Emitting
 * them from the client would turn a claim into self-reported evidence.
 */
export const WORKSPACE_DERIVED_TELEMETRY_EVENTS = [
  "absorbed_by_workspace",
] as const;

/** All workspace telemetry events (client + derived). */
export const WORKSPACE_TELEMETRY_EVENTS = [
  ...WORKSPACE_CLIENT_TELEMETRY_EVENTS,
  ...WORKSPACE_DERIVED_TELEMETRY_EVENTS,
] as const;

export type WorkspaceClientTelemetryEvent =
  (typeof WORKSPACE_CLIENT_TELEMETRY_EVENTS)[number];
export type WorkspaceDerivedTelemetryEvent =
  (typeof WORKSPACE_DERIVED_TELEMETRY_EVENTS)[number];
export type WorkspaceTelemetryEvent = (typeof WORKSPACE_TELEMETRY_EVENTS)[number];

/** Allow-listed telemetry payload keys (defense-in-depth, PII-free). */
export const WORKSPACE_TELEMETRY_PAYLOAD_KEYS = [
  "workspace",
  "tab",
  "route",
  "timestamp",
] as const;

export type WorkspaceTelemetryPayloadKey =
  (typeof WORKSPACE_TELEMETRY_PAYLOAD_KEYS)[number];

/** A Deep Work link to an existing legacy route. Stored WITHOUT locale prefix. */
export interface WorkspaceDeepWorkLink {
  /** Message key (`links.cases`). */
  label: string;
  /** Route path without locale prefix, e.g. "/dashboard/cases". */
  href: string;
}

export interface WorkspaceTabConfig {
  id: WorkspaceTabId;
  /** Message key of the tab label shown in the tab strip. */
  label: string;
  /** Message key of the one operational question this tab answers. */
  question: string;
  /** Deep Work links into existing legacy execution surfaces. */
  deepWork: WorkspaceDeepWorkLink[];
}

export const WORKSPACE_TABS: readonly WorkspaceTabConfig[] = [
  {
    id: "overview",
    label: "tabs.overview.label",
    question: "tabs.overview.question",
    // Overview invariant: Overview SUMMARIZES every tab but does not own any
    // deep workflow directly. Each link below points at a route already owned
    // by another tab (Cases→Case Operations, Members→Members,
    // Continuity→Continuity, Governance→Governance, Documents→Documents).
    deepWork: [
      { label: "links.cases", href: "/dashboard/cases" },
      { label: "links.members", href: "/dashboard/members" },
      { label: "links.continuity", href: "/organizational-continuity-risk" },
      { label: "links.governance", href: "/dashboard/governance" },
      { label: "links.documents", href: "/dashboard/documents" },
    ],
  },
  {
    id: "case-operations",
    label: "tabs.case-operations.label",
    question: "tabs.case-operations.question",
    deepWork: [
      { label: "links.cases", href: "/dashboard/cases" },
      { label: "links.claims", href: "/dashboard/claims" },
      { label: "links.grievances", href: "/dashboard/grievances" },
      { label: "links.intakeQueue", href: "/dashboard/inbox?type=intake" },
      { label: "links.priorities", href: "/dashboard/priorities" },
    ],
  },
  {
    id: "members",
    label: "tabs.members.label",
    question: "tabs.members.question",
    deepWork: [
      { label: "links.membersRoster", href: "/dashboard/members" },
      { label: "links.stewards", href: "/dashboard/stewards" },
      { label: "links.inbox", href: "/dashboard/inbox" },
    ],
  },
  {
    id: "governance",
    label: "tabs.governance.label",
    question: "tabs.governance.question",
    deepWork: [
      { label: "links.governance", href: "/dashboard/governance" },
      { label: "links.governanceCenter", href: "/dashboard/governance-center" },
      { label: "links.compliance", href: "/dashboard/compliance" },
      { label: "links.audits", href: "/dashboard/audits" },
      { label: "links.committees", href: "/dashboard/committees" },
      { label: "links.elections", href: "/dashboard/elections" },
    ],
  },
  {
    id: "continuity",
    label: "tabs.continuity.label",
    question: "tabs.continuity.question",
    deepWork: [
      { label: "links.organizationalContinuityRisk", href: "/organizational-continuity-risk" },
      { label: "links.institutionalContinuityRisk", href: "/institutional-continuity-risk" },
      { label: "links.continuityAssessment", href: "/continuity-assessment/start" },
      { label: "links.continuityIntelligence", href: "/dashboard/continuity-intelligence" },
      { label: "links.continuityPlanning", href: "/dashboard/continuity-planning" },
      { label: "links.institutionalMemory", href: "/dashboard/institutional-memory" },
      { label: "links.knowledgeTransfer", href: "/dashboard/knowledge-transfer" },
      { label: "links.leadership", href: "/dashboard/leadership" },
      { label: "links.governanceRecommendations", href: "/dashboard/governance-recommendations" },
    ],
  },
  {
    id: "financial",
    label: "tabs.financial.label",
    question: "tabs.financial.question",
    deepWork: [
      { label: "links.dues", href: "/dashboard/dues" },
      { label: "links.finance", href: "/dashboard/finance" },
      { label: "links.strikeFund", href: "/dashboard/strike-fund" },
      { label: "links.pension", href: "/dashboard/pension" },
    ],
  },
  {
    id: "documents",
    label: "tabs.documents.label",
    question: "tabs.documents.question",
    deepWork: [
      { label: "links.documents", href: "/dashboard/documents" },
      { label: "links.clauseLibrary", href: "/dashboard/clause-library" },
      { label: "links.knowledgeBase", href: "/dashboard/knowledge-base" },
      { label: "links.precedents", href: "/dashboard/precedents" },
    ],
  },
] as const;

export const DEFAULT_WORKSPACE_TAB: WorkspaceTabId = "overview";

export function getWorkspaceTab(id: string): WorkspaceTabConfig | undefined {
  return WORKSPACE_TABS.find((tab) => tab.id === id);
}

/**
 * The complete set of known static deep-work routes (locale-free, query-free).
 * Telemetry `route` values must be one of these — anything else is dropped so
 * that instance routes carrying case/member identifiers can never be recorded.
 */
/**
 * Static authorized alternates a deep-work control may open when the doctrine
 * href is outside that persona's path policy (EC-005). Not new workspace tabs.
 * Identifier-free so they can be recorded as telemetry routes.
 */
export const WORKSPACE_AUTHORIZED_ALTERNATE_ROUTES = [
  "/dashboard/workbench",
  "/dashboard/intelligence",
] as const;

export const WORKSPACE_KNOWN_ROUTES: ReadonlySet<string> = new Set([
  ...WORKSPACE_TABS.flatMap((tab) => tab.deepWork.map((link) => link.href.split("?")[0])),
  ...WORKSPACE_AUTHORIZED_ALTERNATE_ROUTES,
]);

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_SEGMENT = /^\d+$/;
const LONG_HEX_SEGMENT = /^[0-9a-f]{12,}$/i;

/**
 * Returns true only for safe, static workspace routes.
 *
 * Rejects:
 *  - non-absolute routes
 *  - any segment that looks like a UUID, a numeric id, or a long hex id
 *  - routes deeper / different from the known static route set
 *
 * This protects telemetry against accidentally leaking case or member
 * identifiers via dynamic routes. See UNION_EYES_TELEMETRY_SCHEMA.md.
 */
export function isAllowedTelemetryRoute(route: string): boolean {
  if (typeof route !== "string" || !route.startsWith("/")) return false;
  const path = route.split("?")[0];

  for (const segment of path.split("/").filter(Boolean)) {
    if (UUID_SEGMENT.test(segment)) return false;
    if (NUMERIC_SEGMENT.test(segment)) return false;
    if (LONG_HEX_SEGMENT.test(segment)) return false;
  }

  // Must be a known static workspace route — never a deeper/instance route.
  return WORKSPACE_KNOWN_ROUTES.has(path);
}

