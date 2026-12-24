import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SAGE_FICTIONAL_LABEL } from './institutional-common'
import { SageInstitutionalAuthorityService } from './institutional-authority'
import { SageSourceAttestationService } from './source-attestation'
import { SageInterpretiveChainService } from './interpretive-chain'
import { SageDecisionAndAdoptionService } from './decision-adoption'
import {
  SageAccountabilityChainService,
  accountabilityChainHasRequiredFields,
  spendDisplay,
} from './accountability-chain'

const INST = 'SYN-INST-K5'
const RES = 'SYN-RES-K5'

function actor(id: string, kind: 'human' | 'system' = 'human') {
  return {
    principalId: id,
    institutionId: INST,
    actorKind: kind,
    institutionPositionId: 'SYN-POS-K5',
    applicationRoles: [] as string[],
    authenticated: true,
    fictional: true as const,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

function setup() {
  const authority = new SageInstitutionalAuthorityService()
  const director = actor('SYN-ACT-K5-DIR')
  const reviewer = actor('SYN-ACT-K5-REV')
  authority.registerActor(director)
  authority.registerActor(reviewer)
  authority.attestSeedMandate({
    id: 'SYN-MAN-K5',
    institutionId: INST,
    mandateInstrumentRef: 'SYN-INS-K5',
    instrumentVersion: '1',
    institutionPositionId: 'SYN-POS-K5',
    principalId: director.principalId,
    permittedActionSet: ['authorize_intervention', 'adopt', 'ratify', 'adopt_interpretation', 'attest_source'],
    resourceScope: [RES],
    effectiveAt: '2026-01-01T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    issuer: 'Fictional K5 Council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-01T00:00:00Z',
    adoptionBasis: 'Fictional attested instrument',
    mandateKind: 'ordinary',
  })
  const sources = new SageSourceAttestationService(authority)
  const interpretations = new SageInterpretiveChainService(authority, sources)
  const decisions = new SageDecisionAndAdoptionService(authority)
  const chains = new SageAccountabilityChainService(authority, sources, interpretations, decisions)
  return { authority, sources, interpretations, decisions, chains, director, reviewer }
}

function openChain(chains: SageAccountabilityChainService, director: ReturnType<typeof actor>) {
  return chains.open(director, {
    chainId: 'SYN-CHN-K5',
    institutionId: INST,
    institutionalObjectiveId: 'SYN-OBJ-K5',
    mandateRef: 'SYN-MAN-K5',
    interventionId: 'SYN-INTV-K5',
    authorizationRef: 'SYN-AUTH-K5',
    ownerId: director.principalId,
    resourceId: RES,
    openedAt: '2026-02-01T00:00:00Z',
    fictional: true,
    fictionalLabel: 'FICTIONAL',
  })
}

describe('K5 AccountabilityChain', () => {
  it('exposes every K5 contract field', () => {
    const { chains, director } = setup()
    const chain = openChain(chains, director)
    expect(accountabilityChainHasRequiredFields(chain)).toBe(true)
    expect(chain.fictionalLabel).toBe('FICTIONAL')
  })

  it('T02 shows +4 days (40% above target) as variance without a causal claim', () => {
    const { chains, sources, director } = setup()
    openChain(chains, director)
    sources.register(director, {
      sourceId: 'SYN-SRC-K5-OBS',
      institutionId: INST,
      sourceLocator: 'synthetic:k5/obs',
      systemOfRecord: 'synthetic:k5',
      sourceOwner: INST,
      authorityClass: 'authoritative_source_reference',
      sourceVersion: '1',
      occurredAt: '2026-09-30T00:00:00Z',
      capturedAt: '2026-10-01T00:00:00Z',
      accessBasis: 'fictional-ops-measure',
      sensitivity: 'internal',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    chains.recordExpectedMeasure(director, {
      chainId: 'SYN-CHN-K5',
      expected: 10,
      unit: 'days',
      measurementWindow: '2026-09-01/2026-09-30',
      at: '2026-09-01T00:00:00Z',
    })
    const chain = chains.recordObservedMeasure(director, {
      chainId: 'SYN-CHN-K5',
      observedMeasureRef: 'SYN-OBS-K5',
      sourceId: 'SYN-SRC-K5-OBS',
      value: 14,
      unit: 'days',
      at: '2026-10-01T00:00:00Z',
    })
    expect(chain.variance?.delta).toBe(4)
    expect(chain.variance?.percentAboveTarget).toBe(40)
    expect(chain.variance?.display).toMatch(/\+4 days/)
    expect(chain.variance?.display).toMatch(/40% above target/)
    expect(chain.variance?.causalClaim).toBe(false)
    expect(chain.variance?.consultantCausedDelay).toBe(false)
    expect(chain.variance?.causalAttribution).toBeNull()
  })

  it('T03 shows missing spend as missing and does not infer within-budget from the ceiling', () => {
    const { chains, sources, director } = setup()
    openChain(chains, director)
    chains.recordCommitment(director, {
      chainId: 'SYN-CHN-K5',
      commitmentId: 'SYN-COM-K5',
      resourceRef: 'SYN-RESREF-K5',
      ceilingCad: 80_000,
      at: '2026-02-02T00:00:00Z',
    })
    sources.recordMissing({
      sourceId: 'SYN-SRC-K5-SPEND',
      institutionId: INST,
      capturedAt: '2026-10-01T00:00:00Z',
      actorId: director.principalId,
    })
    const chain = chains.recordSpend(director, {
      chainId: 'SYN-CHN-K5',
      sourceId: 'SYN-SRC-K5-SPEND',
      amountCad: null,
      at: '2026-10-01T00:00:00Z',
    })
    expect(chain.actualSpend.state).toBe('missing')
    expect(spendDisplay(chain.actualSpend)).toBe('missing')
    expect(chain.actualSpend.state === 'missing' && chain.actualSpend.withinBudgetInferred).toBe(false)
    expect(chain.commitmentCeilingCad).toBe(80_000)
  })

  it('T04 keeps competing interpretations unresolved', () => {
    const { chains, sources, interpretations, director, reviewer } = setup()
    openChain(chains, director)
    sources.register(director, {
      sourceId: 'SYN-SRC-K5-OBS',
      institutionId: INST,
      sourceLocator: 'synthetic:k5/obs',
      systemOfRecord: 'synthetic:k5',
      sourceOwner: INST,
      authorityClass: 'authoritative_source_reference',
      sourceVersion: '1',
      occurredAt: '2026-09-30T00:00:00Z',
      capturedAt: '2026-10-01T00:00:00Z',
      accessBasis: 'fictional-ops-measure',
      sensitivity: 'internal',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    interpretations.draft(reviewer, {
      questionId: 'SYN-Q-K5',
      claimId: 'SYN-INT-K5-A',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K5-OBS'],
      assertionKind: 'interpretation',
      confidence: 'low',
      statement: 'Fictional staffing interruption',
      draftedAt: '2026-10-02T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    interpretations.draft(reviewer, {
      questionId: 'SYN-Q-K5',
      claimId: 'SYN-INT-K5-B',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K5-OBS'],
      assertionKind: 'interpretation',
      confidence: 'low',
      statement: 'Fictional incomplete knowledge transfer',
      draftedAt: '2026-10-02T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    interpretations.challenge({
      actor: reviewer,
      claimId: 'SYN-INT-K5-A',
      counterClaimId: 'SYN-INT-K5-B',
      commentary: 'Competing causes remain open',
      at: '2026-10-03T00:00:00Z',
    })
    chains.attachInterpretation(director, { chainId: 'SYN-CHN-K5', claimId: 'SYN-INT-K5-A' })
    const chain = chains.attachInterpretation(director, { chainId: 'SYN-CHN-K5', claimId: 'SYN-INT-K5-B' })
    expect(chain.interpretations).toHaveLength(2)
    expect(chain.interpretations.every((item) => item.authoritative === false)).toBe(true)
    expect(interpretations.listOpenConflicts(INST, 'SYN-Q-K5').length).toBeGreaterThan(0)
  })

  it('T06 refuses a counts-only brief', () => {
    const { chains } = setup()
    expect(() => chains.rejectCountsOnlyBrief({ deliverableCount: 3, observationCount: 1 })).toThrow(
      /Counts-only brief/,
    )
  })

  it('T10 marks stale evidence unresolved and does not promote it to verified', () => {
    const { chains, sources, director } = setup()
    openChain(chains, director)
    sources.recordMissing({
      sourceId: 'SYN-SRC-K5-STALE',
      institutionId: INST,
      capturedAt: '2026-10-01T00:00:00Z',
      actorId: director.principalId,
    })
    const chain = chains.markStaleEvidence(director, {
      chainId: 'SYN-CHN-K5',
      sourceId: 'SYN-SRC-K5-STALE',
      ownerRequestId: 'SYN-REQ-K5-STALE',
      at: '2026-10-02T00:00:00Z',
    })
    expect(chain.staleSourceIds).toContain('SYN-SRC-K5-STALE')
    expect(chain.ownerRequestIds).toContain('SYN-REQ-K5-STALE')
    expect(chain.resolution).toBe('unresolved')
    expect(sources.lookup(INST, 'SYN-SRC-K5-STALE').status).toBe('missing')
  })

  it('records a deliverable and closes out only with a ratify mandate', () => {
    const { chains, director, reviewer } = setup()
    openChain(chains, director)
    const recorded = chains.recordDeliverable(director, {
      chainId: 'SYN-CHN-K5',
      deliverableId: 'SYN-DEL-K5',
      received: true,
      accepted: true,
      at: '2026-03-11T00:00:00Z',
    })
    expect(recorded.deliverableIds).toContain('SYN-DEL-K5')
    expect(() =>
      chains.closeout(reviewer, {
        chainId: 'SYN-CHN-K5',
        resolution: 'Fictional closeout',
        closeoutEvidence: 'Fictional evidence',
        at: '2026-03-14T00:00:00Z',
        resourceId: RES,
      }),
    ).toThrow(SageServiceError)
    const closed = chains.closeout(director, {
      chainId: 'SYN-CHN-K5',
      resolution: 'Fictional closeout',
      closeoutEvidence: 'Fictional evidence',
      at: '2026-03-14T00:00:00Z',
      resourceId: RES,
    })
    expect(closed.closeoutEvidence).toBe('Fictional evidence')
    expect(closed.resolution).toBe('Fictional closeout')
  })

  it('refuses a CLEAR score on chain open', () => {
    const { chains, director } = setup()
    expect(() =>
      chains.open(director, {
        chainId: 'SYN-CHN-K5-SCORE',
        institutionId: INST,
        institutionalObjectiveId: 'SYN-OBJ-K5',
        mandateRef: 'SYN-MAN-K5',
        interventionId: 'SYN-INTV-K5',
        authorizationRef: 'SYN-AUTH-K5',
        ownerId: director.principalId,
        resourceId: RES,
        openedAt: '2026-02-01T00:00:00Z',
        fictional: true,
        fictionalLabel: 'FICTIONAL',
        ...({ score: 12 } as object),
      } as never),
    ).toThrow(SageServiceError)
  })
})
