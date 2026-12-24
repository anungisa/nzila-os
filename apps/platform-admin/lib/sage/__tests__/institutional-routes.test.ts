import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import {
  InMemorySageAuditSink,
  InMemorySageRepository,
  SAGE_FICTIONAL_LABEL,
  SageInstitutionalContractStore,
} from '@nzila/sage-core'
import { fictionalInstitutionId, fictionalPrincipalId } from '../institutional-ids'
import {
  loadInstitutionalSnapshot,
  resetSageInstitutionalMemoryForTests,
  saveInstitutionalSnapshot,
} from '../institutional-persistence'

const h = vi.hoisted(() => ({
  repo: null as unknown as InMemorySageRepository,
  audit: null as unknown as InMemorySageAuditSink,
  userId: 'u-admin' as string | null,
}))

vi.mock('@nzila/platform-auth/entra/server', () => ({
  auth: async () => (h.userId ? { userId: h.userId } : null),
}))
vi.mock('../runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime')>()
  return { ...actual, createSageRuntime: () => ({ repo: h.repo, audit: h.audit }) }
})
vi.mock('@nzila/db/platform', () => ({
  platformDb: {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [] as unknown[] }) }),
    }),
  },
}))

const workspacesRoute = await import('../../../app/api/sage/workspaces/route')
const actorsRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/actors/route'
)
const mandatesRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/mandates/route'
)
const assertRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/mandates/assert/route'
)
const clearRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/clear/route'
)
const overviewRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/route'
)
const actingRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/mandates/acting/route'
)
const successionRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/mandates/succession/route'
)
const sourcesRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/sources/route'
)
const missingSourceRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/sources/missing/route'
)
const attestSourceRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/sources/attest/route'
)
const claimsRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/claims/route'
)
const challengeClaimRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/claims/challenge/route'
)
const unresolvedClaimRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/claims/unresolved/route'
)
const decisionsRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/decisions/route'
)
const declineDecisionRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/decisions/decline/route'
)
const deferDecisionRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/decisions/defer/route'
)
const challengeDecisionRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/decisions/challenge/route'
)
const accountabilityRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/route'
)
const commitmentRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/commitment/route'
)
const spendRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/spend/route'
)
const measuresRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/measures/route'
)
const findingsRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/clear/findings/route'
)
const configurationRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/configuration/route'
)
const revertRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/configuration/revert/route'
)
const exitRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/exit/route'
)
const withdrawRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/exit/withdraw/route'
)
const distinctActorRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/actors/distinct/route'
)
const revokeRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/mandates/revoke/route'
)
const custodyRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/sources/custody/route'
)
const deliverableRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/deliverable/route'
)
const closeoutRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/closeout/route'
)
const escalateRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/clear/escalate/route'
)
const packageRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/clear/package/route'
)
const finalizeRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/clear/finalize/route'
)
const adoptDecisionRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/decisions/adopt/route'
)
const mintRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/mandates/mint/route'
)
const historicalRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/mandates/historical/route'
)
const pinRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/sources/pin/route'
)
const supersedeClaimRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/claims/supersede/route'
)
const proposeDecisionRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/decisions/propose/route'
)
const reviewDecisionRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/decisions/review/route'
)
const supersedeDecisionRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/decisions/supersede/route'
)
const interpretationRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/interpretation/route'
)
const staleRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/stale/route'
)
const reviewChainRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/review/route'
)
const briefRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/accountability/brief/route'
)
const grantsRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/exit/grants/route'
)
const revokeGrantRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/exit/grants/revoke/route'
)
const restrictRoute = await import(
  '../../../app/api/sage/workspaces/[workspaceId]/institutional/exit/restrict/route'
)
const institutionalService = await import('../institutional-service')

const ORG = '00000000-0000-0000-0000-000000000001'
const OTHER_ORG = '00000000-0000-0000-0000-0000000000ff'

beforeEach(() => {
  h.repo = new InMemorySageRepository()
  h.audit = new InMemorySageAuditSink()
  h.userId = 'u-admin'
  process.env.PLATFORM_ADMIN_USER_IDS = 'u-admin'
  resetSageInstitutionalMemoryForTests()
})

function req(
  url: string,
  method: string,
  body?: unknown,
  opts: { orgId?: string; key?: string | null } = {},
): NextRequest {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-org-id': opts.orgId ?? ORG,
  }
  if (method === 'POST' && opts.key !== null) {
    headers['Idempotency-Key'] = opts.key ?? crypto.randomUUID()
  }
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function createWorkspace(): Promise<string> {
  const res = await workspacesRoute.POST(
    req('/api/sage/workspaces', 'POST', {
      name: 'Fictional Institutional Office',
      institutionType: 'other_public_institution',
      riskSurface: 'general_governance',
    }),
  )
  const json = await res.json()
  return json.data.id as string
}

async function registerActor(ws: string) {
  return actorsRoute.POST(
    req(`/api/sage/workspaces/${ws}/institutional/actors`, 'POST', {
      institutionPositionId: 'SYN-POS-OPERATOR',
    }),
    { params: Promise.resolve({ workspaceId: ws }) },
  )
}

async function seedMandate(
  ws: string,
  resourceId: string | string[] = 'SYN-RES-OPERATOR',
  permittedActionSet = ['approve', 'adopt', 'attest_source', 'authorize_intervention'],
) {
  return mandatesRoute.POST(
    req(`/api/sage/workspaces/${ws}/institutional/mandates`, 'POST', {
      id: 'SYN-MAN-OPERATOR',
      mandateInstrumentRef: 'SYN-INS-OPERATOR',
      instrumentVersion: '2026.1',
      institutionPositionId: 'SYN-POS-OPERATOR',
      principalId: fictionalPrincipalId('u-admin'),
      permittedActionSet,
      resourceScope: Array.isArray(resourceId) ? resourceId : [resourceId],
      effectiveAt: '2026-01-01T00:00:00Z',
      expiresAt: '2027-01-01T00:00:00Z',
      issuer: 'Fictional institution issuer',
      issuerVerification: 'verified',
      attestedAt: '2026-01-01T00:00:00Z',
      adoptionBasis: 'Fictional customer-attested seed instrument',
      mandateKind: 'ordinary',
    }),
    { params: Promise.resolve({ workspaceId: ws }) },
  )
}

function mandateBody(overrides: Record<string, unknown> = {}) {
  return {
    id: 'SYN-MAN-ACTING',
    mandateInstrumentRef: 'SYN-INS-ACTING',
    instrumentVersion: '2026.1',
    institutionPositionId: 'SYN-POS-OPERATOR',
    principalId: 'SYN-ACT-ACTING',
    permittedActionSet: ['approve'],
    resourceScope: ['SYN-RES-OPERATOR'],
    effectiveAt: '2026-02-01T00:00:00Z',
    expiresAt: '2026-06-01T00:00:00Z',
    issuer: 'Fictional institution issuer',
    issuerVerification: 'verified',
    attestedAt: '2026-02-01T00:00:00Z',
    adoptionBasis: 'Fictional acting instrument',
    predecessorMandateId: 'SYN-MAN-OPERATOR',
    mandateKind: 'acting',
    ...overrides,
  }
}

async function registerSource(ws: string, sourceId: string, extra: Record<string, unknown> = {}) {
  return sourcesRoute.POST(
    req(`/api/sage/workspaces/${ws}/institutional/sources`, 'POST', {
      sourceId,
      sourceLocator: `fictional://register/${sourceId}`,
      systemOfRecord: 'Fictional manual register',
      sourceOwner: 'SYN-OWN-OPERATOR',
      authorityClass: 'authoritative_source_reference',
      sourceVersion: '1',
      occurredAt: '2026-03-01T00:00:00Z',
      capturedAt: '2026-03-02T00:00:00Z',
      accessBasis: 'manual_source_register',
      sensitivity: 'internal',
      ...extra,
    }),
    { params: Promise.resolve({ workspaceId: ws }) },
  )
}

async function draftClaim(ws: string, claimId: string, sourceId = 'SYN-SRC-OPERATOR') {
  return claimsRoute.POST(
    req(`/api/sage/workspaces/${ws}/institutional/claims`, 'POST', {
      questionId: 'SYN-Q-OPERATOR',
      claimId,
      sourceIds: [sourceId],
      assertionKind: 'interpretation',
      confidence: 'moderate',
      statement: `Fictional interpretive draft ${claimId}`,
      draftedAt: '2026-03-03T00:00:00Z',
    }),
    { params: Promise.resolve({ workspaceId: ws }) },
  )
}

async function seedFacilitatorDecision(ws: string, decisionId = 'SYN-DEC-FACIL') {
  const snapshot = await loadInstitutionalSnapshot(ORG, ws)
  const store = new SageInstitutionalContractStore()
  if (snapshot) store.restore(snapshot)
  const institutionId = fictionalInstitutionId(ws)
  store.authority.registerActor({
    principalId: 'SYN-ACT-FACIL',
    institutionId,
    actorKind: 'facilitator',
    institutionPositionId: 'SYN-POS-FACIL',
    applicationRoles: ['facilitator'],
    authenticated: true,
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  })
  const facilitator = store.authority.getActor('SYN-ACT-FACIL')
  if (!facilitator) throw new Error('Facilitator actor missing')
  store.decisions.draft(facilitator, {
    decisionId,
    institutionId,
    resourceId: 'SYN-RES-OPERATOR',
    title: 'Fictional facilitator decision draft',
    body: 'Fictional draft body for a distinct mandated human.',
    documentVersion: '1',
    draftedAt: '2026-03-04T00:00:00Z',
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  })
  await saveInstitutionalSnapshot(ORG, ws, institutionId, store.snapshot())
}

describe('SAGE institutional K1–K8 routes', () => {
  it('allows a same-org authorized mandate path', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    const asserted = await assertRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/assert`, 'POST', {
        action: 'approve',
        resourceId: 'SYN-RES-OPERATOR',
        commitAt: '2026-06-01T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(asserted.status).toBe(200)
    const json = await asserted.json()
    expect(json.ok).toBe(true)
    expect(json.data.institutionId).toBe(fictionalInstitutionId(ws))
  })

  it('denies a consequential action when the mandate is missing', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    const asserted = await assertRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/assert`, 'POST', {
        action: 'approve',
        resourceId: 'SYN-RES-OPERATOR',
        commitAt: '2026-06-01T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(asserted.status).toBe(403)
    const json = await asserted.json()
    expect(json.ok).toBe(false)
    expect(json.error.message).toMatch(/mandate/i)
  })

  it('denies a missing authentication classification on the service path', async () => {
    const ws = await createWorkspace()
    await expect(
      institutionalService.getInstitutionalOverviewForScope(
        { actorId: 'u-admin', orgId: ORG, orgRole: 'admin' },
        ws,
      ),
    ).rejects.toThrow(/actor kind is required|missing or unknown/i)
  })

  it('returns 404 for a cross-org workspace', async () => {
    const ws = await createWorkspace()
    const res = await overviewRoute.GET(
      req(`/api/sage/workspaces/${ws}/institutional`, 'GET', undefined, { orgId: OTHER_ORG }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(res.status).toBe(404)
  })

  it('rejects a CLEAR score attempt', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    const res = await clearRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/clear`, 'POST', {
        questionId: 'SYN-CLR-OPERATOR',
        institutionalQuestion: 'Fictional CLEAR question',
        accountableOwnerId: fictionalPrincipalId('u-admin'),
        tier: 2,
        createdAt: '2026-03-05T00:00:00Z',
        score: 87,
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error.code).toBe('INVARIANT_VIOLATION')
  })

  it('allows an acting mandate when the grantor holds delegate', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws, 'SYN-RES-OPERATOR', ['delegate', 'approve'])).status).toBe(201)
    const res = await actingRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/acting`, 'POST', mandateBody()),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.data.mandateKind).toBe('acting')
    expect(json.data.predecessorMandateId).toBe('SYN-MAN-OPERATOR')
  })

  it('denies an acting mandate without a delegate grant', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    const res = await actingRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/acting`, 'POST', mandateBody()),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(res.status).toBe(403)
  })

  it('allows a succession mandate for a distinct successor principal', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws, 'SYN-RES-OPERATOR', ['grant_authority', 'approve'])).status).toBe(201)
    const res = await successionRoute.POST(
      req(
        `/api/sage/workspaces/${ws}/institutional/mandates/succession`,
        'POST',
        mandateBody({
          id: 'SYN-MAN-SUCCESSOR',
          mandateInstrumentRef: 'SYN-INS-SUCCESSOR',
          principalId: 'SYN-ACT-SUCCESSOR',
          institutionPositionId: 'SYN-POS-SUCCESSOR',
          mandateKind: 'succession',
          adoptionBasis: 'Fictional successor instrument',
        }),
      ),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.data.mandateKind).toBe('succession')
    expect(json.data.successorOfPrincipalId).toBe(fictionalPrincipalId('u-admin'))
  })

  it('denies succession onto the same principal', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws, 'SYN-RES-OPERATOR', ['grant_authority'])).status).toBe(201)
    const res = await successionRoute.POST(
      req(
        `/api/sage/workspaces/${ws}/institutional/mandates/succession`,
        'POST',
        mandateBody({
          id: 'SYN-MAN-SUCCESSOR',
          principalId: fictionalPrincipalId('u-admin'),
          mandateKind: 'succession',
        }),
      ),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(res.status).toBe(403)
  })

  it('records a missing source without inventing a narrative and refuses attestation', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    const missing = await missingSourceRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/sources/missing`, 'POST', {
        sourceId: 'SYN-SRC-MISSING',
        capturedAt: '2026-03-02T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(missing.status).toBe(201)
    const missingJson = await missing.json()
    expect(missingJson.data.attestationStatus).toBe('missing')
    expect(missingJson.data.sourceLocator).toBe('')
    const attest = await attestSourceRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/sources/attest`, 'POST', {
        sourceId: 'SYN-SRC-MISSING',
        resourceId: 'SYN-RES-OPERATOR',
        authorityInstrumentRef: 'SYN-INS-OPERATOR',
        attestedAt: '2026-03-03T00:00:00Z',
        expectedOwner: 'SYN-OWN-OPERATOR',
        expectedVersion: '1',
        expectedOccurredAt: '2026-03-01T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(attest.status).toBe(403)
  })

  it('keeps conflicting source statements open', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect(
      (
        await registerSource(ws, 'SYN-SRC-CONFLICT-A', {
          claimKey: 'acceptance',
          statement: 'Fictional statement A',
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await registerSource(ws, 'SYN-SRC-CONFLICT-B', {
          claimKey: 'acceptance',
          statement: 'Fictional statement B',
        })
      ).status,
    ).toBe(201)
    const listed = await sourcesRoute.GET(
      req(`/api/sage/workspaces/${ws}/institutional/sources`, 'GET'),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(listed.status).toBe(200)
    const json = await listed.json()
    expect(json.data.conflicts).toHaveLength(1)
    expect(json.data.conflicts[0].collapsed).toBe(false)
  })

  it('allows claim challenge and unresolved marking, and denies challenge without a registered actor', async () => {
    const ws = await createWorkspace()
    const denied = await challengeClaimRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/claims/challenge`, 'POST', {
        claimId: 'SYN-CLM-OPERATOR',
        counterClaimId: 'SYN-CLM-COUNTER',
        commentary: 'Fictional challenge',
        at: '2026-03-04T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(denied.status).toBe(403)
    expect((await registerActor(ws)).status).toBe(201)
    expect((await registerSource(ws, 'SYN-SRC-OPERATOR')).status).toBe(201)
    expect((await draftClaim(ws, 'SYN-CLM-OPERATOR')).status).toBe(201)
    expect((await draftClaim(ws, 'SYN-CLM-COUNTER')).status).toBe(201)
    const challenged = await challengeClaimRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/claims/challenge`, 'POST', {
        claimId: 'SYN-CLM-OPERATOR',
        counterClaimId: 'SYN-CLM-COUNTER',
        commentary: 'Fictional challenge; contradictory claims remain visible',
        at: '2026-03-04T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(challenged.status).toBe(200)
    expect((await challenged.json()).data.disposition).toBe('challenged')
    const unresolved = await unresolvedClaimRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/claims/unresolved`, 'POST', {
        claimId: 'SYN-CLM-OPERATOR',
        uncertainty: 'Fictional unresolved interpretation',
        at: '2026-03-04T12:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(unresolved.status).toBe(200)
    expect((await unresolved.json()).data.disposition).toBe('unresolved')
  })

  it('allows decline, defer, and challenge for a distinct mandated human and denies self-decline', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    expect(
      (
        await decisionsRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/decisions`, 'POST', {
            decisionId: 'SYN-DEC-SELF',
            resourceId: 'SYN-RES-OPERATOR',
            title: 'Fictional self draft',
            body: 'Fictional self draft body',
            documentVersion: '1',
            draftedAt: '2026-03-04T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const selfDecline = await declineDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/decline`, 'POST', {
        decisionId: 'SYN-DEC-SELF',
        declinedDecisionId: 'SYN-DEC-SELF-DECL',
        at: '2026-03-06T00:00:00Z',
        reason: 'Fictional self decline',
        futureReviewContext: 'Fictional future review',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(selfDecline.status).toBe(403)

    await seedFacilitatorDecision(ws, 'SYN-DEC-DECLINE')
    const declined = await declineDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/decline`, 'POST', {
        decisionId: 'SYN-DEC-DECLINE',
        declinedDecisionId: 'SYN-DEC-DECLINED',
        at: '2026-03-06T00:00:00Z',
        reason: 'Fictional decline reason',
        futureReviewContext: 'Fictional future review context',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(declined.status).toBe(200)
    expect((await declined.json()).data.disposition).toBe('declined')

    await seedFacilitatorDecision(ws, 'SYN-DEC-DEFER')
    const deferred = await deferDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/defer`, 'POST', {
        decisionId: 'SYN-DEC-DEFER',
        at: '2026-03-06T00:00:00Z',
        reason: 'Fictional honest deferral',
        reviewDueAt: '2026-04-01T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(deferred.status).toBe(200)
    expect((await deferred.json()).data.disposition).toBe('deferred')

    await seedFacilitatorDecision(ws, 'SYN-DEC-CHALLENGE')
    const challenged = await challengeDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/challenge`, 'POST', {
        decisionId: 'SYN-DEC-CHALLENGE',
        at: '2026-03-06T00:00:00Z',
        commentary: 'Fictional decision challenge',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(challenged.status).toBe(200)
    expect((await challenged.json()).data.disposition).toBe('disputed')
  })

  it('records commitment, missing spend, and measures, and denies commitment without a registered actor', async () => {
    const ws = await createWorkspace()
    const denied = await commitmentRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/commitment`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        commitmentId: 'SYN-COM-OPERATOR',
        resourceRef: 'SYN-RES-OPERATOR',
        ceilingCad: 30000,
        at: '2026-03-08T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(denied.status).toBe(403)
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    expect(
      (
        await accountabilityRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/accountability`, 'POST', {
            chainId: 'SYN-CHN-OPERATOR',
            institutionalObjectiveId: 'SYN-OBJ-OPERATOR',
            mandateRef: 'SYN-MAN-OPERATOR',
            interventionId: 'SYN-INT-OPERATOR',
            authorizationRef: 'SYN-AUTH-OPERATOR',
            ownerId: fictionalPrincipalId('u-admin'),
            resourceId: 'SYN-RES-OPERATOR',
            openedAt: '2026-03-07T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const commitment = await commitmentRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/commitment`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        commitmentId: 'SYN-COM-OPERATOR',
        resourceRef: 'SYN-RES-OPERATOR',
        ceilingCad: 30000,
        at: '2026-03-08T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(commitment.status).toBe(200)
    const spend = await spendRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/spend`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        sourceId: 'SYN-SRC-MISSING',
        amountCad: null,
        at: '2026-03-09T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(spend.status).toBe(200)
    const spendJson = await spend.json()
    expect(spendJson.data.actualSpend.state).toBe('missing')
    expect(spendJson.data.actualSpend.withinBudgetInferred).toBe(false)
    const expected = await measuresRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/measures`, 'POST', {
        kind: 'expected',
        chainId: 'SYN-CHN-OPERATOR',
        expected: 10,
        unit: 'days',
        measurementWindow: '2026-09',
        at: '2026-03-10T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(expected.status).toBe(200)
    const observed = await measuresRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/measures`, 'POST', {
        kind: 'observed',
        chainId: 'SYN-CHN-OPERATOR',
        observedMeasureRef: 'SYN-OBS-OPERATOR',
        sourceId: 'SYN-SRC-MISSING',
        value: null,
        unit: 'days',
        at: '2026-03-11T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(observed.status).toBe(200)
    expect((await observed.json()).data.observedMeasure.state).toBe('missing')
  })

  it('records a CLEAR pillar finding and rejects a score on that path', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect(
      (
        await clearRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/clear`, 'POST', {
            questionId: 'SYN-CLR-OPERATOR',
            institutionalQuestion: 'Fictional CLEAR question',
            accountableOwnerId: fictionalPrincipalId('u-admin'),
            tier: 2,
            createdAt: '2026-03-05T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const scored = await findingsRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/clear/findings`, 'POST', {
        questionId: 'SYN-CLR-OPERATOR',
        pillar: 'continuity',
        statement: 'Fictional continuity finding',
        confidence: 'moderate',
        uncertainty: 'Fictional uncertainty',
        rubric: [{ dimension: 'provenance', note: 'Fictional provenance note' }],
        score: 12,
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(scored.status).toBe(422)
    const finding = await findingsRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/clear/findings`, 'POST', {
        questionId: 'SYN-CLR-OPERATOR',
        pillar: 'continuity',
        statement: 'Fictional continuity finding',
        confidence: 'moderate',
        uncertainty: 'Fictional uncertainty',
        rubric: [{ dimension: 'provenance', note: 'Fictional provenance note' }],
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(finding.status).toBe(200)
    const json = await finding.json()
    expect(json.data.pillarFindings).toHaveLength(1)
    expect(json.data.clearAddsScore).toBe(false)
  })

  it('reverts configuration to the prior version and denies revert without a prior version', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect(
      (await seedMandate(ws, ['SYN-CFG-OPERATOR', 'SYN-CFG-OPERATOR-V2'], ['approve'])).status,
    ).toBe(201)
    const apply = (configurationId: string, appliedAt: string, days: number) =>
      configurationRoute.POST(
        req(`/api/sage/workspaces/${ws}/institutional/configuration`, 'POST', {
          configurationId,
          institutionType: 'other_public_institution',
          profileFamily: 'civic_services_office',
          organizationBoundary: 'Fictional civic services office',
          effectiveAt: appliedAt,
          defaultClearTier: 2,
          privacySensitivity: 'internal',
          officialLanguageRequirements: 'en-CA_and_fr-CA',
          retainAdoptedRecordsDays: days,
          retainWorkingNotesDays: 180,
          appliedAt,
        }),
        { params: Promise.resolve({ workspaceId: ws }) },
      )
    expect((await apply('SYN-CFG-OPERATOR', '2026-03-01T00:00:00Z', 2555)).status).toBe(201)
    const premature = await revertRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/configuration/revert`, 'POST', {
        configurationId: 'SYN-CFG-OPERATOR',
        at: '2026-03-02T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(premature.status).toBe(403)
    expect((await apply('SYN-CFG-OPERATOR-V2', '2026-04-01T00:00:00Z', 2000)).status).toBe(201)
    const reverted = await revertRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/configuration/revert`, 'POST', {
        configurationId: 'SYN-CFG-OPERATOR-V2',
        at: '2026-04-02T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(reverted.status).toBe(200)
    expect((await reverted.json()).data.configurationId).toBe('SYN-CFG-OPERATOR')
  })

  it('withdraws consent after an authorized exit package and denies withdrawal without consent', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws, ['SYN-RES-OPERATOR', 'SYN-PKG-WITHDRAW'], ['ratify'])).status).toBe(201)
    const denied = await withdrawRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/exit/withdraw`, 'POST', {
        withdrawnAt: '2026-03-13T00:00:00Z',
        holdId: 'SYN-HLD-OPERATOR',
        packageId: 'SYN-PKG-WITHDRAW',
        contentVersion: '1',
        generatedAt: '2026-03-13T00:00:00Z',
        auditCorrelationId: 'SYN-AUD-WITHDRAW',
        sourceIds: [],
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(denied.status).toBe(403)
    expect(
      (
        await exitRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/exit`, 'POST', {
            consentedAt: '2026-03-01T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const withdrawn = await withdrawRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/exit/withdraw`, 'POST', {
        withdrawnAt: '2026-03-13T00:00:00Z',
        holdId: 'SYN-HLD-OPERATOR',
        packageId: 'SYN-PKG-WITHDRAW',
        contentVersion: '1',
        generatedAt: '2026-03-13T00:00:00Z',
        auditCorrelationId: 'SYN-AUD-WITHDRAW',
        sourceIds: [],
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(withdrawn.status).toBe(200)
    const json = await withdrawn.json()
    expect(json.data.consent.consented).toBe(false)
    expect(json.data.consent.collectionStopped).toBe(true)
  })

  it('revokes a mandate with grant_authority and denies later consequential use', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws, 'SYN-RES-OPERATOR', ['grant_authority', 'approve'])).status).toBe(201)
    const revoked = await revokeRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/revoke`, 'POST', {
        mandateId: 'SYN-MAN-OPERATOR',
        revokedAt: '2026-06-01T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(revoked.status).toBe(200)
    expect((await revoked.json()).data.revokedAt).toBe('2026-06-01T00:00:00Z')
    const asserted = await assertRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/assert`, 'POST', {
        action: 'approve',
        resourceId: 'SYN-RES-OPERATOR',
        commitAt: '2026-06-02T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(asserted.status).toBe(403)
  })

  it('denies mandate revoke without a grant_authority mandate', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    const revoked = await revokeRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/revoke`, 'POST', {
        mandateId: 'SYN-MAN-OPERATOR',
        revokedAt: '2026-06-01T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(revoked.status).toBe(403)
  })

  it('transfers source custody with a transfer_custody mandate and denies without it', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    expect((await registerSource(ws, 'SYN-SRC-OPERATOR')).status).toBe(201)
    const denied = await custodyRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/sources/custody`, 'POST', {
        sourceId: 'SYN-SRC-OPERATOR',
        resourceId: 'SYN-RES-OPERATOR',
        successorInstrumentRef: 'SYN-INS-SUCCESSOR',
        newOwner: 'SYN-OWN-SUCCESSOR',
        at: '2026-07-02T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(denied.status).toBe(403)

    const wsAllow = await createWorkspace()
    expect((await registerActor(wsAllow)).status).toBe(201)
    expect(
      (await seedMandate(wsAllow, 'SYN-RES-OPERATOR', ['attest_source', 'transfer_custody'])).status,
    ).toBe(201)
    expect((await registerSource(wsAllow, 'SYN-SRC-OPERATOR')).status).toBe(201)
    const transferred = await custodyRoute.POST(
      req(`/api/sage/workspaces/${wsAllow}/institutional/sources/custody`, 'POST', {
        sourceId: 'SYN-SRC-OPERATOR',
        resourceId: 'SYN-RES-OPERATOR',
        successorInstrumentRef: 'SYN-INS-SUCCESSOR',
        newOwner: 'SYN-OWN-SUCCESSOR',
        at: '2026-07-02T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: wsAllow }) },
    )
    expect(transferred.status).toBe(200)
    const json = await transferred.json()
    expect(json.data.sourceOwner).toBe('SYN-OWN-SUCCESSOR')
    expect(json.data.custodyTrail.at(-1).action).toBe('transferred')
  })

  it('records a deliverable and closes out with a ratify mandate, and denies closeout without ratify', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws, 'SYN-RES-OPERATOR', ['authorize_intervention', 'ratify'])).status).toBe(201)
    expect(
      (
        await accountabilityRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/accountability`, 'POST', {
            chainId: 'SYN-CHN-OPERATOR',
            institutionalObjectiveId: 'SYN-OBJ-OPERATOR',
            mandateRef: 'SYN-MAN-OPERATOR',
            interventionId: 'SYN-INT-OPERATOR',
            authorizationRef: 'SYN-AUTH-OPERATOR',
            ownerId: fictionalPrincipalId('u-admin'),
            resourceId: 'SYN-RES-OPERATOR',
            openedAt: '2026-03-07T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const deliverable = await deliverableRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/deliverable`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        deliverableId: 'SYN-DEL-OPERATOR',
        received: true,
        accepted: true,
        at: '2026-03-11T12:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(deliverable.status).toBe(200)
    expect((await deliverable.json()).data.deliverableIds).toContain('SYN-DEL-OPERATOR')
    const closed = await closeoutRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/closeout`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        resolution: 'Fictional human closeout',
        closeoutEvidence: 'Fictional closeout evidence',
        at: '2026-03-14T00:00:00Z',
        resourceId: 'SYN-RES-OPERATOR',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(closed.status).toBe(200)
    expect((await closed.json()).data.closeoutEvidence).toBe('Fictional closeout evidence')

    const wsDeny = await createWorkspace()
    expect((await registerActor(wsDeny)).status).toBe(201)
    expect((await seedMandate(wsDeny, 'SYN-RES-OPERATOR', ['authorize_intervention'])).status).toBe(201)
    expect(
      (
        await accountabilityRoute.POST(
          req(`/api/sage/workspaces/${wsDeny}/institutional/accountability`, 'POST', {
            chainId: 'SYN-CHN-OPERATOR',
            institutionalObjectiveId: 'SYN-OBJ-OPERATOR',
            mandateRef: 'SYN-MAN-OPERATOR',
            interventionId: 'SYN-INT-OPERATOR',
            authorizationRef: 'SYN-AUTH-OPERATOR',
            ownerId: fictionalPrincipalId('u-admin'),
            resourceId: 'SYN-RES-OPERATOR',
            openedAt: '2026-03-07T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: wsDeny }) },
        )
      ).status,
    ).toBe(201)
    const denied = await closeoutRoute.POST(
      req(`/api/sage/workspaces/${wsDeny}/institutional/accountability/closeout`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        resolution: 'Fictional human closeout',
        closeoutEvidence: 'Fictional closeout evidence',
        at: '2026-03-14T00:00:00Z',
        resourceId: 'SYN-RES-OPERATOR',
      }),
      { params: Promise.resolve({ workspaceId: wsDeny }) },
    )
    expect(denied.status).toBe(403)
  })

  it('escalates a CLEAR tier, denies downward escalation, and finalizes only a complete package', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect(
      (
        await clearRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/clear`, 'POST', {
            questionId: 'SYN-CLR-OPERATOR',
            institutionalQuestion: 'Fictional CLEAR question',
            accountableOwnerId: fictionalPrincipalId('u-admin'),
            tier: 2,
            createdAt: '2026-03-05T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const premature = await finalizeRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/clear/finalize`, 'POST', {
        questionId: 'SYN-CLR-OPERATOR',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(premature.status).toBe(403)
    const downward = await escalateRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/clear/escalate`, 'POST', {
        questionId: 'SYN-CLR-OPERATOR',
        nextTier: 1,
        at: '2026-03-06T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(downward.status).toBe(403)
    const scored = await escalateRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/clear/escalate`, 'POST', {
        questionId: 'SYN-CLR-OPERATOR',
        nextTier: 3,
        at: '2026-03-06T00:00:00Z',
        score: 9,
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(scored.status).toBe(422)
    const escalated = await escalateRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/clear/escalate`, 'POST', {
        questionId: 'SYN-CLR-OPERATOR',
        nextTier: 3,
        at: '2026-03-06T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(escalated.status).toBe(200)
    const escalatedJson = await escalated.json()
    expect(escalatedJson.data.tier).toBe(3)
    expect(escalatedJson.data.version).toBe(2)
    expect(escalatedJson.data.finalized).toBe(false)
    expect(escalatedJson.data.clearAddsScore).toBe(false)

    for (const pillar of ['continuity', 'legitimacy', 'evidence', 'accountability', 'readiness']) {
      const finding = await findingsRoute.POST(
        req(`/api/sage/workspaces/${ws}/institutional/clear/findings`, 'POST', {
          questionId: 'SYN-CLR-OPERATOR',
          pillar,
          statement: `Fictional ${pillar} finding`,
          confidence: 'moderate',
          uncertainty: 'Fictional uncertainty',
          rubric: [{ dimension: 'provenance', note: 'Fictional provenance note' }],
        }),
        { params: Promise.resolve({ workspaceId: ws }) },
      )
      expect(finding.status).toBe(200)
    }
    for (const element of [
      'institutional_question',
      'scope_and_exclusions',
      'service_or_process_owner',
      'evidence_source_register',
      'confidence_level',
      'uncertainty_and_next_evidence',
      'authority_or_policy_basis',
      'privacy_atip_screen',
      'inclusion_screen_where_relevant',
      'accountable_function_review',
    ]) {
      const recorded = await packageRoute.POST(
        req(`/api/sage/workspaces/${ws}/institutional/clear/package`, 'POST', {
          questionId: 'SYN-CLR-OPERATOR',
          element,
        }),
        { params: Promise.resolve({ workspaceId: ws }) },
      )
      expect(recorded.status).toBe(200)
    }
    const finalized = await finalizeRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/clear/finalize`, 'POST', {
        questionId: 'SYN-CLR-OPERATOR',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(finalized.status).toBe(200)
    const finalizedJson = await finalized.json()
    expect(finalizedJson.data.finalized).toBe(true)
    expect(finalizedJson.data.clearAddsScore).toBe(false)
  })

  it('lets the session actor adopt a distinct facilitator draft and still denies self-adoption', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    const missingKind = await distinctActorRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/actors/distinct`, 'POST', {
        principalId: 'SYN-ACT-FACIL',
        institutionPositionId: 'SYN-POS-FACIL',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(missingKind.status).toBe(400)
    const distinct = await distinctActorRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/actors/distinct`, 'POST', {
        principalId: 'SYN-ACT-FACIL',
        institutionPositionId: 'SYN-POS-FACIL',
        actorKind: 'facilitator',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(distinct.status).toBe(201)
    const distinctJson = await distinct.json()
    expect(distinctJson.data.authenticated).toBe(false)
    expect(distinctJson.data.actorKind).toBe('facilitator')

    expect(
      (
        await decisionsRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/decisions`, 'POST', {
            decisionId: 'SYN-DEC-SELF',
            resourceId: 'SYN-RES-OPERATOR',
            title: 'Fictional self draft',
            body: 'Fictional self draft body',
            documentVersion: '1',
            draftedAt: '2026-03-04T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const selfAdopt = await adoptDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/adopt`, 'POST', {
        decisionId: 'SYN-DEC-SELF',
        adoptedDecisionId: 'SYN-DEC-SELF-ADOPT',
        at: '2026-03-06T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(selfAdopt.status).toBe(403)

    expect(
      (
        await decisionsRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/decisions`, 'POST', {
            decisionId: 'SYN-DEC-FACIL',
            resourceId: 'SYN-RES-OPERATOR',
            title: 'Fictional facilitator draft',
            body: 'Fictional draft body for a distinct mandated human.',
            documentVersion: '1',
            draftedAt: '2026-03-04T00:00:00Z',
            draftedByPrincipalId: 'SYN-ACT-FACIL',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const adopted = await adoptDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/adopt`, 'POST', {
        decisionId: 'SYN-DEC-FACIL',
        adoptedDecisionId: 'SYN-DEC-ADOPTED',
        at: '2026-03-06T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(adopted.status).toBe(200)
    const adoptedJson = await adopted.json()
    expect(adoptedJson.data.disposition).toBe('adopted')
    expect(adoptedJson.data.humanReviewerId).toBe(fictionalPrincipalId('u-admin'))
  })

  it('mints a mandate with grant_authority and denies mint without that mandate', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws, 'SYN-RES-OPERATOR', ['approve'])).status).toBe(201)
    const denied = await mintRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/mint`, 'POST', {
        id: 'SYN-MAN-MINTED',
        mandateInstrumentRef: 'SYN-INS-MINTED',
        instrumentVersion: '2026.1',
        institutionPositionId: 'SYN-POS-MINTED',
        principalId: 'SYN-ACT-MINTED',
        permittedActionSet: ['approve'],
        resourceScope: ['SYN-RES-OPERATOR'],
        effectiveAt: '2026-03-01T00:00:00Z',
        expiresAt: '2027-03-01T00:00:00Z',
        issuer: 'Fictional institution issuer',
        issuerVerification: 'verified',
        attestedAt: '2026-03-01T00:00:00Z',
        adoptionBasis: 'Fictional minted instrument',
        mandateKind: 'ordinary',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(denied.status).toBe(403)

    const wsAllow = await createWorkspace()
    expect((await registerActor(wsAllow)).status).toBe(201)
    expect((await seedMandate(wsAllow, 'SYN-RES-OPERATOR', ['grant_authority', 'approve'])).status).toBe(201)
    const minted = await mintRoute.POST(
      req(`/api/sage/workspaces/${wsAllow}/institutional/mandates/mint`, 'POST', {
        id: 'SYN-MAN-MINTED',
        mandateInstrumentRef: 'SYN-INS-MINTED',
        instrumentVersion: '2026.1',
        institutionPositionId: 'SYN-POS-MINTED',
        principalId: 'SYN-ACT-MINTED',
        permittedActionSet: ['approve'],
        resourceScope: ['SYN-RES-OPERATOR'],
        effectiveAt: '2026-03-01T00:00:00Z',
        expiresAt: '2027-03-01T00:00:00Z',
        issuer: 'Fictional institution issuer',
        issuerVerification: 'verified',
        attestedAt: '2026-03-01T00:00:00Z',
        adoptionBasis: 'Fictional minted instrument',
        mandateKind: 'ordinary',
      }),
      { params: Promise.resolve({ workspaceId: wsAllow }) },
    )
    expect(minted.status).toBe(201)
    expect((await minted.json()).data.id).toBe('SYN-MAN-MINTED')
  })

  it('evaluates historical mandate validity and denies an unknown mandate', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws)).status).toBe(201)
    const historic = await historicalRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/historical`, 'POST', {
        mandateId: 'SYN-MAN-OPERATOR',
        at: '2026-06-01T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(historic.status).toBe(200)
    expect((await historic.json()).data.historicallyValid).toBe(true)
    const later = await historicalRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/historical`, 'POST', {
        mandateId: 'SYN-MAN-OPERATOR',
        at: '2027-01-02T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(later.status).toBe(200)
    expect((await later.json()).data.historicallyValid).toBe(false)
    const missing = await historicalRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/historical`, 'POST', {
        mandateId: 'SYN-MAN-UNKNOWN',
        at: '2026-06-01T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(missing.status).toBe(404)
  })

  it('verifies a matching source pin, marks a mismatch uncertain, and denies a missing source', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await registerSource(ws, 'SYN-SRC-OPERATOR')).status).toBe(201)
    const matched = await pinRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/sources/pin`, 'POST', {
        sourceId: 'SYN-SRC-OPERATOR',
        expectedVersion: '1',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(matched.status).toBe(200)
    expect((await matched.json()).data.matched).toBe(true)
    const mismatched = await pinRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/sources/pin`, 'POST', {
        sourceId: 'SYN-SRC-OPERATOR',
        expectedVersion: '2',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(mismatched.status).toBe(200)
    const mismatchedJson = await mismatched.json()
    expect(mismatchedJson.data.matched).toBe(false)
    expect(mismatchedJson.data.source.attestationStatus).toBe('uncertain')
    expect(
      (
        await missingSourceRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/sources/missing`, 'POST', {
            sourceId: 'SYN-SRC-MISSING',
            capturedAt: '2026-03-02T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const missing = await pinRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/sources/pin`, 'POST', {
        sourceId: 'SYN-SRC-MISSING',
        expectedVersion: '1',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(missing.status).toBe(403)
  })

  it('proposes and reviews a decision, supersedes a claim and a later adopted decision, and denies unregistered actors', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect(
      (await seedMandate(ws, 'SYN-RES-OPERATOR', ['adopt', 'adopt_interpretation', 'approve'])).status,
    ).toBe(201)
    expect(
      (
        await decisionsRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/decisions`, 'POST', {
            decisionId: 'SYN-DEC-OPERATOR',
            resourceId: 'SYN-RES-OPERATOR',
            title: 'Fictional operator decision draft',
            body: 'Fictional draft body',
            documentVersion: '1',
            draftedAt: '2026-03-04T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const proposed = await proposeDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/propose`, 'POST', {
        decisionId: 'SYN-DEC-OPERATOR',
        at: '2026-03-05T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(proposed.status).toBe(200)
    expect((await proposed.json()).data.disposition).toBe('proposed')
    const reviewed = await reviewDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/review`, 'POST', {
        decisionId: 'SYN-DEC-OPERATOR',
        at: '2026-03-05T12:00:00Z',
        commentary: 'Fictional human review',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(reviewed.status).toBe(200)
    expect((await reviewed.json()).data.disposition).toBe('reviewed')

    expect((await registerSource(ws, 'SYN-SRC-OPERATOR')).status).toBe(201)
    expect((await draftClaim(ws, 'SYN-CLM-OPERATOR')).status).toBe(201)
    expect((await draftClaim(ws, 'SYN-CLM-SUCCESSOR')).status).toBe(201)
    const supersededClaim = await supersedeClaimRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/claims/supersede`, 'POST', {
        claimId: 'SYN-CLM-OPERATOR',
        successorClaimId: 'SYN-CLM-SUCCESSOR',
        resourceId: 'SYN-RES-OPERATOR',
        at: '2026-03-07T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(supersededClaim.status).toBe(200)
    expect((await supersededClaim.json()).data.disposition).toBe('superseded')

    const distinct = await distinctActorRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/actors/distinct`, 'POST', {
        principalId: 'SYN-ACT-FACIL',
        institutionPositionId: 'SYN-POS-FACIL',
        actorKind: 'facilitator',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(distinct.status).toBe(201)
    expect(
      (
        await decisionsRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/decisions`, 'POST', {
            decisionId: 'SYN-DEC-FACIL',
            resourceId: 'SYN-RES-OPERATOR',
            title: 'Fictional facilitator draft',
            body: 'Fictional draft body for a distinct mandated human.',
            documentVersion: '1',
            draftedAt: '2026-03-04T00:00:00Z',
            draftedByPrincipalId: 'SYN-ACT-FACIL',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    expect(
      (
        await adoptDecisionRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/decisions/adopt`, 'POST', {
            decisionId: 'SYN-DEC-FACIL',
            adoptedDecisionId: 'SYN-DEC-ADOPTED',
            at: '2026-03-06T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(200)
    expect(
      (
        await decisionsRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/decisions`, 'POST', {
            decisionId: 'SYN-DEC-FACIL-2',
            resourceId: 'SYN-RES-OPERATOR',
            title: 'Fictional successor draft',
            body: 'Fictional successor body.',
            documentVersion: '1',
            draftedAt: '2026-03-07T00:00:00Z',
            draftedByPrincipalId: 'SYN-ACT-FACIL',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    expect(
      (
        await adoptDecisionRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/decisions/adopt`, 'POST', {
            decisionId: 'SYN-DEC-FACIL-2',
            adoptedDecisionId: 'SYN-DEC-SUCCESSOR',
            at: '2026-03-08T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(200)
    const premature = await supersedeDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/supersede`, 'POST', {
        decisionId: 'SYN-DEC-ADOPTED',
        successorDecisionId: 'SYN-DEC-FACIL-2',
        at: '2026-03-08T12:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(premature.status).toBe(403)
    const superseded = await supersedeDecisionRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/decisions/supersede`, 'POST', {
        decisionId: 'SYN-DEC-ADOPTED',
        successorDecisionId: 'SYN-DEC-SUCCESSOR',
        at: '2026-03-08T12:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(superseded.status).toBe(200)
    expect((await superseded.json()).data.disposition).toBe('superseded')

    const wsDeny = await createWorkspace()
    const unregistered = await proposeDecisionRoute.POST(
      req(`/api/sage/workspaces/${wsDeny}/institutional/decisions/propose`, 'POST', {
        decisionId: 'SYN-DEC-OPERATOR',
        at: '2026-03-05T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: wsDeny }) },
    )
    expect(unregistered.status).toBe(403)
  })

  it('attaches interpretation, marks stale evidence, sets review, and refuses an incomplete executive brief', async () => {
    const ws = await createWorkspace()
    expect((await registerActor(ws)).status).toBe(201)
    expect((await seedMandate(ws, 'SYN-RES-OPERATOR', ['authorize_intervention'])).status).toBe(201)
    expect((await registerSource(ws, 'SYN-SRC-OPERATOR')).status).toBe(201)
    expect((await draftClaim(ws, 'SYN-CLM-OPERATOR')).status).toBe(201)
    expect(
      (
        await missingSourceRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/sources/missing`, 'POST', {
            sourceId: 'SYN-SRC-MISSING',
            capturedAt: '2026-03-02T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    expect(
      (
        await accountabilityRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/accountability`, 'POST', {
            chainId: 'SYN-CHN-OPERATOR',
            institutionalObjectiveId: 'SYN-OBJ-OPERATOR',
            mandateRef: 'SYN-MAN-OPERATOR',
            interventionId: 'SYN-INT-OPERATOR',
            authorizationRef: 'SYN-AUTH-OPERATOR',
            ownerId: fictionalPrincipalId('u-admin'),
            resourceId: 'SYN-RES-OPERATOR',
            openedAt: '2026-03-07T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(201)
    const attached = await interpretationRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/interpretation`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        claimId: 'SYN-CLM-OPERATOR',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(attached.status).toBe(200)
    expect((await attached.json()).data.interpretations).toHaveLength(1)
    const stale = await staleRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/stale`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        sourceId: 'SYN-SRC-MISSING',
        ownerRequestId: 'SYN-REQ-STALE',
        at: '2026-03-12T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(stale.status).toBe(200)
    expect((await stale.json()).data.resolution).toBe('unresolved')
    const reviewed = await reviewChainRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/review`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
        reviewDueAt: '2026-04-01T00:00:00Z',
        nextDecisionOwner: fictionalPrincipalId('u-admin'),
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(reviewed.status).toBe(200)
    const brief = await briefRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/brief`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(brief.status).toBe(403)

    expect(
      (
        await commitmentRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/accountability/commitment`, 'POST', {
            chainId: 'SYN-CHN-OPERATOR',
            commitmentId: 'SYN-COM-OPERATOR',
            resourceRef: 'SYN-RES-OPERATOR',
            ceilingCad: 30000,
            at: '2026-03-08T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(200)
    expect(
      (
        await measuresRoute.POST(
          req(`/api/sage/workspaces/${ws}/institutional/accountability/measures`, 'POST', {
            kind: 'observed',
            chainId: 'SYN-CHN-OPERATOR',
            observedMeasureRef: 'SYN-OBS-OPERATOR',
            sourceId: 'SYN-SRC-OPERATOR',
            value: 8,
            unit: 'days',
            at: '2026-03-11T00:00:00Z',
          }),
          { params: Promise.resolve({ workspaceId: ws }) },
        )
      ).status,
    ).toBe(200)
    const complete = await briefRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/accountability/brief`, 'POST', {
        chainId: 'SYN-CHN-OPERATOR',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(complete.status).toBe(200)
    const completeJson = await complete.json()
    expect(completeJson.data.briefAuthorizes).toBe(false)
    expect(completeJson.data.countsOnly).toBe(false)
    expect(completeJson.data.causalClaim).toBe(false)
  })

  it('grants, revokes, and restricts exit recipients, and denies those actions without a registered actor', async () => {
    const ws = await createWorkspace()
    const denied = await grantsRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/exit/grants`, 'POST', {
        grantId: 'SYN-GRT-OPERATOR',
        recipientId: 'SYN-RCP-OPERATOR',
        grantedAt: '2026-03-01T00:00:00Z',
        expiresAt: '2026-12-31T00:00:00Z',
        purpose: 'Fictional authorized recipient review',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(denied.status).toBe(403)
    expect((await registerActor(ws)).status).toBe(201)
    expect((await registerSource(ws, 'SYN-SRC-OPERATOR')).status).toBe(201)
    const granted = await grantsRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/exit/grants`, 'POST', {
        grantId: 'SYN-GRT-OPERATOR',
        recipientId: 'SYN-RCP-OPERATOR',
        grantedAt: '2026-03-01T00:00:00Z',
        expiresAt: '2026-12-31T00:00:00Z',
        purpose: 'Fictional authorized recipient review',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(granted.status).toBe(201)
    const revoked = await revokeGrantRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/exit/grants/revoke`, 'POST', {
        grantId: 'SYN-GRT-OPERATOR',
        revokedAt: '2026-03-13T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(revoked.status).toBe(200)
    expect((await revoked.json()).data.revokedAt).toBe('2026-03-13T00:00:00Z')
    const restricted = await restrictRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/exit/restrict`, 'POST', {
        sourceId: 'SYN-SRC-OPERATOR',
        status: 'restricted',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(restricted.status).toBe(200)
    expect((await restricted.json()).data.status).toBe('restricted')
    const missingGrant = await revokeGrantRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/exit/grants/revoke`, 'POST', {
        grantId: 'SYN-GRT-UNKNOWN',
        revokedAt: '2026-03-13T00:00:00Z',
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(missingGrant.status).toBe(404)
    const crossOrg = await grantsRoute.GET(
      req(`/api/sage/workspaces/${ws}/institutional/exit/grants`, 'GET', undefined, { orgId: OTHER_ORG }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(crossOrg.status).toBe(404)
    const scored = await mintRoute.POST(
      req(`/api/sage/workspaces/${ws}/institutional/mandates/mint`, 'POST', {
        id: 'SYN-MAN-MINTED',
        mandateInstrumentRef: 'SYN-INS-MINTED',
        instrumentVersion: '2026.1',
        institutionPositionId: 'SYN-POS-MINTED',
        principalId: 'SYN-ACT-MINTED',
        permittedActionSet: ['approve'],
        resourceScope: ['SYN-RES-OPERATOR'],
        effectiveAt: '2026-03-01T00:00:00Z',
        expiresAt: '2027-03-01T00:00:00Z',
        issuer: 'Fictional institution issuer',
        issuerVerification: 'verified',
        attestedAt: '2026-03-01T00:00:00Z',
        adoptionBasis: 'Fictional minted instrument',
        score: 12,
      }),
      { params: Promise.resolve({ workspaceId: ws }) },
    )
    expect(scored.status).toBe(400)
  })
})
