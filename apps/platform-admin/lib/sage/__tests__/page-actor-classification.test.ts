/**
 * SAGE page actor-classification regression.
 *
 * Phase 0 confirmed several SAGE pages assembled `{ actorId, orgId, orgRole }`
 * and dropped the trusted `authenticationType` supplied by `getPageOrgContext`.
 * `createSageServiceContext` fail-closes without that classification. These
 * tests prove pages now forward the trusted field, and that missing/unknown
 * classification is still rejected.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nzila/platform-auth/entra/server', () => ({ auth: async () => null }))

const { createSageServiceContext, resolveSageActorKind } = await import('../runtime')

const PAGE_ORG_CONTEXT = {
  actorId: 'operator-1',
  orgId: '00000000-0000-0000-0000-000000000001',
  orgRole: 'org_admin',
  orgName: 'Fictional Civic Office',
  authenticationType: 'interactive_user' as const,
}

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'

const capturedScopes: unknown[] = []

function recordScope(scope: unknown) {
  capturedScopes.push(scope)
}

vi.mock('../../page-org-context', () => ({
  getPageOrgContext: async () => ({ status: 'ok', context: PAGE_ORG_CONTEXT }),
}))

vi.mock('../../org-page-fallbacks', () => ({
  ActiveOrgBadge: () => null,
  ForbiddenPanel: () => null,
  OrgPickerPanel: () => null,
}))

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
  notFound: () => {
    throw new Error('notFound')
  },
}))

vi.mock('next-intl/server', () => ({
  getTranslations: async () => {
    const t = (key: string) => key
    t.has = () => true
    return t
  },
}))

vi.mock('next/link', () => ({
  default: ({ children }: { children?: unknown }) => children ?? null,
}))

vi.mock('../../../app/sage/components/create-workspace-form', () => ({
  CreateWorkspaceForm: () => null,
}))
vi.mock('../../../app/sage/components/evidence/create-source-form', () => ({
  CreateSourceForm: () => null,
}))
vi.mock('../../../app/sage/components/evidence/source-list', () => ({
  SourceList: () => null,
}))
vi.mock('../../../app/sage/components/evidence/create-item-form', () => ({
  CreateItemForm: () => null,
}))
vi.mock('../../../app/sage/components/evidence/item-list', () => ({
  ItemList: () => null,
}))
vi.mock('../../../app/sage/components/governance/create-boundary-flag-form', () => ({
  CreateBoundaryFlagForm: () => null,
}))
vi.mock('../../../app/sage/components/governance/boundary-flag-list', () => ({
  BoundaryFlagList: () => null,
}))
vi.mock('../../../app/sage/components/governance/create-review-note-form', () => ({
  CreateReviewNoteForm: () => null,
}))
vi.mock('../../../app/sage/components/governance/review-note-list', () => ({
  ReviewNoteList: () => null,
}))
vi.mock('../../../app/sage/components/governance/create-decision-record-form', () => ({
  CreateDecisionRecordForm: () => null,
}))
vi.mock('../../../app/sage/components/governance/decision-record-list', () => ({
  DecisionRecordList: () => null,
}))
vi.mock('../../../app/sage/components/exports/create-export-request-form', () => ({
  CreateExportRequestForm: () => null,
}))
vi.mock('../../../app/sage/components/exports/export-request-list', () => ({
  ExportRequestList: () => null,
}))
vi.mock('../../../app/sage/components/exports/export-package-list', () => ({
  ExportPackageList: () => null,
}))
vi.mock('../../../app/sage/components/exports/records-lifecycle-panel', () => ({
  RecordsLifecyclePanel: () => null,
}))

vi.mock('../workspace-service', () => ({
  listSageWorkspacesForScope: async (scope: unknown) => {
    recordScope(scope)
    return { workspaces: [] }
  },
  getSageWorkspaceForScope: async (scope: unknown) => {
    recordScope(scope)
    return {
      id: WORKSPACE_ID,
      name: 'Fictional workspace',
      institutionType: 'regulator',
      riskSurface: 'regulatory_boundary',
      status: 'active',
      boundaryProfile: {
        prohibitedUses: [],
        excludedSourceClasses: [],
        requiredReviewers: [],
        exportRestrictions: [],
      },
    }
  },
  getSageWorkspaceSummaryForScope: async (scope: unknown) => {
    recordScope(scope)
    return {
      counts: {
        evidenceSources: 0,
        evidenceItems: 0,
        boundaryFlags: 0,
        decisionRecords: 0,
        openExportRequests: 0,
      },
    }
  },
}))

vi.mock('../evidence-service', () => ({
  listSageEvidenceSourcesForScope: async (scope: unknown) => {
    recordScope(scope)
    return { sources: [] }
  },
  listSageEvidenceItemsForScope: async (scope: unknown) => {
    recordScope(scope)
    return { items: [] }
  },
}))

vi.mock('../governance-service', () => ({
  listSageBoundaryFlagsForScope: async (scope: unknown) => {
    recordScope(scope)
    return { flags: [] }
  },
  listSageReviewNotesForScope: async (scope: unknown) => {
    recordScope(scope)
    return { notes: [] }
  },
  listSageDecisionRecordsForScope: async (scope: unknown) => {
    recordScope(scope)
    return { decisions: [] }
  },
}))

vi.mock('../export-service', () => ({
  listSageExportRequestsForScope: async (scope: unknown) => {
    recordScope(scope)
    return { requests: [] }
  },
  listSageExportPackagesForScope: async (scope: unknown) => {
    recordScope(scope)
    return { packages: [] }
  },
}))

vi.mock('../records-service', () => ({
  listDestructionRequestsForScope: async (scope: unknown) => {
    recordScope(scope)
    return []
  },
}))

vi.mock('../delivery-service', () => ({
  listDeliveryRecipientsForScope: async (scope: unknown) => {
    recordScope(scope)
    return []
  },
  listDeliveryRequestsForScope: async (scope: unknown) => {
    recordScope(scope)
    return []
  },
  listDeliveryGrantsForScope: async (scope: unknown) => {
    recordScope(scope)
    return []
  },
}))

vi.mock('../institutional-service', () => ({
  getInstitutionalOverviewForScope: async (scope: unknown) => {
    recordScope(scope)
    return {
      principalId: 'SYN-ACT-OPERATOR',
      actors: [],
      mandates: [],
      sources: [],
      sourceConflicts: [],
      claims: [],
      decisions: [],
      chains: [],
      questions: [],
      configuration: null,
      consent: null,
      recipientGrants: [],
      sourceRestrictions: [],
      exitPackages: [],
      method: {
        ociMethodVersion: '1.1',
        phases: [],
        clearAddsScore: false,
      },
    }
  },
}))

vi.mock('../../../app/sage/components/institutional/institutional-actions', () => ({
  InstitutionalActions: () => null,
}))

const SAGE_PAGES = [
  {
    name: 'workspace index',
    load: () => import('../../../app/sage/page'),
    invoke: async (Page: { default: (props: never) => Promise<unknown> }) =>
      Page.default({ searchParams: Promise.resolve({}) } as never),
  },
  {
    name: 'workspace overview',
    load: () => import('../../../app/sage/[workspaceId]/page'),
    invoke: async (Page: { default: (props: never) => Promise<unknown> }) =>
      Page.default({
        params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
        searchParams: Promise.resolve({}),
      } as never),
  },
  {
    name: 'evidence',
    load: () => import('../../../app/sage/[workspaceId]/evidence/page'),
    invoke: async (Page: { default: (props: never) => Promise<unknown> }) =>
      Page.default({
        params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
        searchParams: Promise.resolve({}),
      } as never),
  },
  {
    name: 'governance',
    load: () => import('../../../app/sage/[workspaceId]/governance/page'),
    invoke: async (Page: { default: (props: never) => Promise<unknown> }) =>
      Page.default({
        params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
        searchParams: Promise.resolve({}),
      } as never),
  },
  {
    name: 'exports',
    load: () => import('../../../app/sage/[workspaceId]/exports/page'),
    invoke: async (Page: { default: (props: never) => Promise<unknown> }) =>
      Page.default({
        params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
        searchParams: Promise.resolve({}),
      } as never),
  },
  {
    name: 'delivery',
    load: () => import('../../../app/sage/[workspaceId]/delivery/page'),
    invoke: async (Page: { default: (props: never) => Promise<unknown> }) =>
      Page.default({
        params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
        searchParams: Promise.resolve({}),
      } as never),
  },
  {
    name: 'institutional',
    load: () => import('../../../app/sage/[workspaceId]/institutional/page'),
    invoke: async (Page: { default: (props: never) => Promise<unknown> }) =>
      Page.default({
        params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
        searchParams: Promise.resolve({}),
      } as never),
  },
] as const

const SAGE_PAGE_SOURCES = [
  'app/sage/page.tsx',
  'app/sage/[workspaceId]/page.tsx',
  'app/sage/[workspaceId]/evidence/page.tsx',
  'app/sage/[workspaceId]/governance/page.tsx',
  'app/sage/[workspaceId]/exports/page.tsx',
  'app/sage/[workspaceId]/delivery/page.tsx',
  'app/sage/[workspaceId]/institutional/page.tsx',
]

beforeEach(() => {
  capturedScopes.length = 0
})

describe('SAGE actor classification (fail-closed runtime)', () => {
  const base = { actorId: 'u', orgId: 'o', orgRole: 'org_admin' }

  it('accepts a trusted interactive_user context as a human actor', () => {
    expect(resolveSageActorKind({ ...base, authenticationType: 'interactive_user' })).toBe('human')
    const ctx = createSageServiceContext({
      ...base,
      authenticationType: 'interactive_user',
    })
    expect(ctx.actor.actorKind).toBe('human')
    expect(ctx.actor.actorId).toBe('u')
  })

  it('rejects a missing classification and never defaults to human', () => {
    expect(() => resolveSageActorKind({ ...base })).toThrow(/actor kind is required/i)
    expect(() => createSageServiceContext({ ...base })).toThrow(/actor kind is required/i)
  })

  it('rejects an unknown authentication type', () => {
    expect(() =>
      resolveSageActorKind({ ...base, authenticationType: 'phished' as never }),
    ).toThrow(/missing or unknown/i)
  })
})

describe('SAGE pages forward trusted authenticationType', () => {
  it.each(SAGE_PAGES)('$name passes interactive_user through to SAGE services', async (page) => {
    const loaded = await page.load()
    await page.invoke(loaded)
    expect(capturedScopes.length).toBeGreaterThan(0)
    for (const scope of capturedScopes) {
      expect(scope).toEqual(
        expect.objectContaining({
          actorId: PAGE_ORG_CONTEXT.actorId,
          orgId: PAGE_ORG_CONTEXT.orgId,
          orgRole: PAGE_ORG_CONTEXT.orgRole,
          authenticationType: 'interactive_user',
        }),
      )
    }
  })

  it('does not reconstruct a stripped { actorId, orgId, orgRole } page scope', () => {
    const root = resolve(__dirname, '../../..')
    for (const relative of SAGE_PAGE_SOURCES) {
      const source = readFileSync(resolve(root, relative), 'utf8')
      expect(source, relative).not.toMatch(/actorId:\s*result\.context\.actorId/)
      expect(source, relative).toMatch(/result\.context/)
    }
  })
})
