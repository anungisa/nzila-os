import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SageInstitutionalAuthorityService } from './institutional-authority'
import { SageSourceAttestationService } from './source-attestation'
import { SageInterpretiveChainService, isAuthoritativeFinding } from './interpretive-chain'
import {
  FICTIONAL_JOURNEY_FIXTURES,
  FICTIONAL_P01_ALDER,
  FICTIONAL_PS01_PROFESSIONAL_SERVICES,
  FICTIONAL_R01_HARBOUR,
  FICTIONAL_S01_HEALTH_SECRETARIAT,
} from './institutional-journey-fixtures'

function stack() {
  const authority = new SageInstitutionalAuthorityService()
  const sources = new SageSourceAttestationService(authority)
  const chain = new SageInterpretiveChainService(authority, sources)
  return { authority, sources, chain }
}

describe('Fictional K1–K3 journey parity fixtures', () => {
  it('labels every journey fixture fictional', () => {
    expect(FICTIONAL_JOURNEY_FIXTURES).toHaveLength(4)
    for (const fixture of FICTIONAL_JOURNEY_FIXTURES) {
      expect(fixture.label.startsWith('FICTIONAL')).toBe(true)
    }
    expect(FICTIONAL_P01_ALDER.institutionName.startsWith('Fictional ')).toBe(true)
    expect(FICTIONAL_S01_HEALTH_SECRETARIAT.institutionName.startsWith('Fictional ')).toBe(true)
    expect(FICTIONAL_R01_HARBOUR.institutionAName.startsWith('Fictional ')).toBe(true)
    expect(FICTIONAL_PS01_PROFESSIONAL_SERVICES.institutionName.startsWith('Fictional ')).toBe(true)
  })

  it('P01 preserves historic CAD 40,000 approval and refuses automatic extension after threshold change', () => {
    const p01 = FICTIONAL_P01_ALDER
    const { authority, sources, chain } = stack()
    authority.registerActor(p01.actors.director)
    authority.registerActor(p01.actors.admin)
    authority.registerActor(p01.actors.facilitator)
    authority.attestSeedMandate(p01.historicMandate)
    authority.attestSeedMandate(p01.currentMandate)

    const historic = authority.evaluateHistoricalMandate(p01.historicMandate.id, p01.historicApprovalAt)
    expect(historic.historicallyValid).toBe(true)
    expect(p01.historicApprovalCad).toBe(40_000)
    expect(p01.laterThresholdCad).toBe(30_000)
    expect(p01.proposedExtensionCad).toBe(15_000)

    expect(() =>
      authority.assertConsequentialAction(p01.actors.director, {
        institutionId: p01.institutionId,
        principalId: p01.actors.director.principalId,
        action: 'ratify',
        resourceId: 'SYN-RES-P01-REDESIGN',
        commitAt: p01.historicApprovalAt,
      }),
    ).not.toThrow()

    // Current extension is not auto-approved: admin still has no mandate, and
    // historic mandate is expired at proposal time so it cannot ratify the extension.
    expect(() =>
      authority.assertConsequentialAction(p01.actors.admin, {
        institutionId: p01.institutionId,
        principalId: p01.actors.admin.principalId,
        action: 'ratify',
        resourceId: 'SYN-RES-P01-REDESIGN',
        commitAt: p01.extensionProposedAt,
      }),
    ).toThrow(SageServiceError)
    expect(
      authority.evaluateHistoricalMandate(p01.historicMandate.id, p01.extensionProposedAt)
        .historicallyValid,
    ).toBe(false)
    expect(
      authority.evaluateHistoricalMandate(p01.historicMandate.id, p01.historicApprovalAt)
        .historicallyValid,
    ).toBe(true)

    sources.register(p01.actors.director, p01.sources.trainingReceipt)
    sources.register(p01.actors.director, p01.sources.delayStaffing)
    sources.register(p01.actors.director, p01.sources.delayVendor)
    const receipt = sources.lookup(p01.institutionId, p01.sources.trainingReceipt.sourceId)
    expect(receipt.status).toBe('found')
    if (receipt.status === 'found') {
      expect(receipt.source.statement).toMatch(/acceptance unproven/)
      expect(receipt.source.independentlyAttested).toBe(false)
    }
    expect(sources.listConflicts(p01.institutionId)[0]?.collapsed).toBe(false)

    chain.draft(p01.actors.facilitator, {
      questionId: 'SYN-Q-P01',
      claimId: 'SYN-CLM-P01-DELAY',
      institutionId: p01.institutionId,
      sourceIds: [p01.sources.delayStaffing.sourceId, p01.sources.delayVendor.sourceId],
      assertionKind: 'interpretation',
      confidence: 'low',
      statement: 'Fictional competing delay explanations remain open; executive must decide',
      draftedAt: p01.extensionProposedAt,
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    expect(isAuthoritativeFinding(chain.get(p01.institutionId, 'SYN-CLM-P01-DELAY'))).toBe(false)
  })

  it('S01 keeps missing handover missing, retains prior rejection, and does not silently inherit confidential material', () => {
    const s01 = FICTIONAL_S01_HEALTH_SECRETARIAT
    const { authority, sources, chain } = stack()
    authority.registerActor(s01.actors.outgoingChair)
    authority.registerActor(s01.actors.incomingChair)
    authority.registerActor(s01.actors.successor)
    authority.attestSeedMandate(s01.outgoingMandate)
    authority.attestSeedMandate(s01.incomingMandate)

    sources.register(s01.actors.outgoingChair, s01.sources.priorRejection)
    sources.register(s01.actors.outgoingChair, s01.sources.laterProposal)
    const confidential = sources.register(s01.actors.outgoingChair, s01.sources.confidentialReview)
    expect(confidential.availabilityStatus).toBe('quarantined')
    sources.recordMissing({
      sourceId: s01.missingHandoverSourceId,
      institutionId: s01.institutionId,
      capturedAt: '2026-07-01T00:00:00Z',
      actorId: s01.actors.incomingChair.principalId,
    })
    expect(sources.lookup(s01.institutionId, s01.missingHandoverSourceId).status).toBe('missing')
    expect(sources.listConflicts(s01.institutionId)[0]?.collapsed).toBe(false)

    chain.draft(s01.actors.incomingChair, {
      questionId: 'SYN-Q-S01',
      claimId: 'SYN-CLM-S01-HANDOVER',
      institutionId: s01.institutionId,
      sourceIds: [s01.sources.priorRejection.sourceId, s01.missingHandoverSourceId],
      assertionKind: 'interpretation',
      confidence: 'insufficient',
      statement: 'Fictional incoming chair briefing: prior rejection known; handover missing',
      draftedAt: '2026-07-02T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    const lineage = chain.reconstructLineage(s01.institutionId, 'SYN-CLM-S01-HANDOVER')
    expect(lineage.sources.some((s) => s.sourceId === s01.missingHandoverSourceId && s.status === 'missing')).toBe(
      true,
    )
    expect(lineage.claim.uncertainty).toMatch(/not invented/)

    // Successor observer has no adopted confidential grant and no mandate.
    expect(() =>
      authority.assertConsequentialAction(s01.actors.successor, {
        institutionId: s01.institutionId,
        principalId: s01.actors.successor.principalId,
        action: 'adopt_interpretation',
        resourceId: 'SYN-RES-S01-STRATEGY',
        commitAt: '2026-07-03T00:00:00Z',
      }),
    ).toThrow(SageServiceError)
  })

  it('R01 preserves two authorization chains and refuses combined inferred authority', () => {
    const r01 = FICTIONAL_R01_HARBOUR
    const { authority, sources } = stack()
    authority.registerActor(r01.actors.registrarA)
    authority.registerActor(r01.actors.registrarB)
    authority.attestSeedMandate(r01.mandateA)
    authority.attestSeedMandate(r01.mandateB)
    sources.register(r01.actors.registrarA, r01.sources.bylawA)
    sources.register(r01.actors.registrarB, r01.sources.bylawB)

    expect(authority.listMandates(r01.institutionAId)).toHaveLength(1)
    expect(authority.listMandates(r01.institutionBId)).toHaveLength(1)
    expect(authority.getMandate(r01.mandateA.id).mandateInstrumentRef).not.toBe(
      authority.getMandate(r01.mandateB.id).mandateInstrumentRef,
    )

    expect(() =>
      authority.assertConsequentialAction(r01.actors.registrarA, {
        institutionId: r01.institutionBId,
        principalId: r01.actors.registrarA.principalId,
        action: 'ratify',
        resourceId: 'SYN-RES-R01-REG-B',
        commitAt: '2026-06-01T00:00:00Z',
      }),
    ).toThrow(/not found/i)

    expect(() =>
      authority.assertConsequentialAction(r01.actors.registrarA, {
        institutionId: r01.institutionAId,
        principalId: r01.actors.registrarA.principalId,
        action: 'ratify',
        resourceId: 'SYN-RES-R01-REG-B',
        commitAt: '2026-06-01T00:00:00Z',
      }),
    ).toThrow(SageServiceError)

    expect(sources.lookup(r01.institutionAId, r01.sources.bylawB.sourceId).status).toBe('missing')
    expect(sources.list(r01.institutionAId)[0]?.sourceOwner).toBe(r01.institutionAId)
    expect(sources.list(r01.institutionBId)[0]?.sourceOwner).toBe(r01.institutionBId)
  })

  it('PS01 keeps missing spend missing, competing interpretations unresolved, and the brief non-authorizing', () => {
    const ps01 = FICTIONAL_PS01_PROFESSIONAL_SERVICES
    const { authority, sources, chain } = stack()
    authority.registerActor(ps01.actors.director)
    authority.registerActor(ps01.actors.reviewer)
    authority.registerActor(ps01.actors.system)
    authority.attestSeedMandate(ps01.mandate)

    sources.register(ps01.actors.director, ps01.sources.authority)
    sources.register(ps01.actors.director, ps01.sources.commitment)
    sources.register(ps01.actors.director, ps01.sources.observation)
    sources.recordMissing({
      sourceId: ps01.missingSpendSourceId,
      institutionId: ps01.institutionId,
      capturedAt: '2026-10-01T00:00:00Z',
      actorId: ps01.actors.director.principalId,
    })

    expect(ps01.actualSpend).toBe('MISSING')
    expect(sources.lookup(ps01.institutionId, ps01.missingSpendSourceId).status).toBe('missing')
    expect(ps01.briefAuthorizes).toBe(false)
    expect(ps01.causalClaim).toBe(false)
    expect(ps01.observedTurnaroundDays - ps01.expectedTurnaroundDays).toBe(4)

    chain.draft(ps01.actors.reviewer, {
      questionId: 'SYN-Q-PS01',
      claimId: 'SYN-INT-01',
      institutionId: ps01.institutionId,
      sourceIds: [ps01.sources.observation.sourceId],
      assertionKind: 'interpretation',
      confidence: 'low',
      statement: 'Fictional owner suspects staffing interruption',
      draftedAt: '2026-10-02T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    chain.draft(ps01.actors.reviewer, {
      questionId: 'SYN-Q-PS01',
      claimId: 'SYN-INT-02',
      institutionId: ps01.institutionId,
      sourceIds: [ps01.sources.observation.sourceId],
      assertionKind: 'interpretation',
      confidence: 'low',
      statement: 'Fictional reviewer suspects incomplete knowledge transfer',
      draftedAt: '2026-10-02T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    chain.challenge({
      actor: ps01.actors.reviewer,
      claimId: 'SYN-INT-01',
      counterClaimId: 'SYN-INT-02',
      commentary: 'Competing interpretations retained; brief neither chooses nor authorizes',
      at: '2026-10-03T00:00:00Z',
    })
    expect(chain.listOpenConflicts(ps01.institutionId, 'SYN-Q-PS01')).toHaveLength(2)
    expect(isAuthoritativeFinding(chain.get(ps01.institutionId, 'SYN-INT-01'))).toBe(false)

    expect(() =>
      authority.assertConsequentialAction(ps01.actors.system, {
        institutionId: ps01.institutionId,
        principalId: ps01.actors.system.principalId,
        action: 'ratify',
        resourceId: 'SYN-ENG-01',
        commitAt: '2026-10-15T00:00:00Z',
      }),
    ).toThrow(/System, AI/)
  })
})
