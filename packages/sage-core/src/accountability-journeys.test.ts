import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SageInstitutionalAuthorityService } from './institutional-authority'
import { SageSourceAttestationService } from './source-attestation'
import { SageInterpretiveChainService, isAuthoritativeFinding } from './interpretive-chain'
import { SageDecisionAndAdoptionService, isAuthoritativeDecision } from './decision-adoption'
import { SageAccountabilityChainService, spendDisplay } from './accountability-chain'
import { SageClearMethodService } from './clear-method'
import {
  FICTIONAL_P01_ALDER,
  FICTIONAL_PS01_PROFESSIONAL_SERVICES,
} from './institutional-journey-fixtures'

function stack() {
  const authority = new SageInstitutionalAuthorityService()
  const sources = new SageSourceAttestationService(authority)
  const interpretations = new SageInterpretiveChainService(authority, sources)
  const decisions = new SageDecisionAndAdoptionService(authority)
  const chains = new SageAccountabilityChainService(authority, sources, interpretations, decisions)
  const clear = new SageClearMethodService()
  return { authority, sources, interpretations, decisions, chains, clear }
}

describe('FICTIONAL P01 and PS01 accountability fixtures', () => {
  it('P01 keeps historic CAD 40,000 approval, current CAD 30,000 threshold, missing spend, and no causal claim', () => {
    const p01 = FICTIONAL_P01_ALDER
    const { authority, sources, interpretations, decisions, chains, clear } = stack()
    authority.registerActor(p01.actors.director)
    authority.registerActor(p01.actors.reviewer)
    authority.registerActor(p01.actors.facilitator)
    authority.attestSeedMandate(p01.historicMandate)
    authority.attestSeedMandate(p01.currentMandate)

    sources.register(p01.actors.director, p01.sources.historicApproval)
    sources.register(p01.actors.director, p01.sources.trainingReceipt)
    sources.register(p01.actors.director, p01.sources.delayStaffing)
    sources.register(p01.actors.director, p01.sources.delayVendor)
    sources.recordMissing({
      sourceId: p01.missingSpendSourceId,
      institutionId: p01.institutionId,
      capturedAt: p01.extensionProposedAt,
      actorId: p01.actors.director.principalId,
    })

    const evaluation = chains.evaluateP01Threshold(p01.actors.director, {
      historicMandateId: p01.historicMandate.id,
      historicApprovalAt: p01.historicApprovalAt,
      historicApprovalCad: p01.historicApprovalCad,
      currentMandateId: p01.currentMandate.id,
      currentThresholdCad: p01.laterThresholdCad,
      proposedExtensionCad: p01.proposedExtensionCad,
      proposedAt: p01.extensionProposedAt,
      institutionId: p01.institutionId,
      resourceId: 'SYN-RES-P01-REDESIGN',
    })
    expect(evaluation.historicMandateValid).toBe(true)
    expect(evaluation.historicApprovalRewritten).toBe(false)
    expect(evaluation.historicApprovalCad).toBe(40_000)
    expect(evaluation.currentThresholdCad).toBe(30_000)
    expect(evaluation.combinedCommitmentCad).toBe(55_000)
    expect(evaluation.exceedsCurrentThreshold).toBe(true)
    expect(evaluation.automaticApproval).toBe(false)
    expect(evaluation.executiveMustDecide).toBe(true)
    expect(evaluation.currentMandateEffective).toBe(true)

    const chain = chains.open(p01.actors.director, {
      chainId: 'SYN-CHN-P01',
      institutionId: p01.institutionId,
      institutionalObjectiveId: 'SYN-OBJ-P01',
      mandateRef: p01.currentMandate.id,
      interventionId: 'SYN-INTV-P01',
      authorizationRef: 'SYN-AUTH-P01',
      ownerId: p01.actors.director.principalId,
      resourceId: 'SYN-RES-P01-REDESIGN',
      openedAt: p01.extensionProposedAt,
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    expect(chain.fictionalLabel).toBe('FICTIONAL')
    chains.recordCommitment(p01.actors.director, {
      chainId: 'SYN-CHN-P01',
      commitmentId: 'SYN-COM-P01',
      resourceRef: 'SYN-RESREF-P01',
      ceilingCad: p01.historicApprovalCad,
      at: p01.extensionProposedAt,
    })
    const withSpend = chains.recordSpend(p01.actors.director, {
      chainId: 'SYN-CHN-P01',
      sourceId: p01.missingSpendSourceId,
      amountCad: null,
      at: p01.extensionProposedAt,
    })
    expect(p01.actualSpend).toBe('MISSING')
    expect(spendDisplay(withSpend.actualSpend)).toBe('missing')

    sources.register(p01.actors.director, {
      sourceId: 'SYN-SRC-P01-OBS',
      institutionId: p01.institutionId,
      sourceLocator: 'synthetic:alder/delay-measure',
      systemOfRecord: 'synthetic:alder-ops',
      sourceOwner: p01.institutionId,
      authorityClass: 'authoritative_source_reference',
      sourceVersion: '1',
      occurredAt: '2026-02-20T00:00:00Z',
      capturedAt: '2026-02-21T00:00:00Z',
      accessBasis: 'fictional-ops-measure',
      sensitivity: 'internal',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    chains.recordExpectedMeasure(p01.actors.director, {
      chainId: 'SYN-CHN-P01',
      expected: p01.expectedDelayDays,
      unit: 'days',
      measurementWindow: '2026-02',
      at: p01.extensionProposedAt,
    })
    const observed = chains.recordObservedMeasure(p01.actors.director, {
      chainId: 'SYN-CHN-P01',
      observedMeasureRef: 'SYN-OBS-P01',
      sourceId: 'SYN-SRC-P01-OBS',
      value: p01.observedDelayDays,
      unit: 'days',
      at: p01.extensionProposedAt,
    })
    expect(observed.variance?.delta).toBe(4)
    expect(observed.variance?.causalClaim).toBe(false)
    expect(p01.causalClaim).toBe(false)

    const receipt = sources.lookup(p01.institutionId, p01.sources.trainingReceipt.sourceId)
    expect(receipt.status).toBe('found')
    if (receipt.status === 'found') {
      expect(receipt.source.statement).toMatch(/acceptance unproven/)
    }
    chains.recordDeliverable(p01.actors.director, {
      chainId: 'SYN-CHN-P01',
      deliverableId: 'SYN-DEL-P01-TRAIN',
      received: true,
      accepted: false,
      at: p01.extensionProposedAt,
    })

    interpretations.draft(p01.actors.facilitator, {
      questionId: 'SYN-Q-P01',
      claimId: 'SYN-CLM-P01-DELAY',
      institutionId: p01.institutionId,
      sourceIds: [p01.sources.delayStaffing.sourceId, p01.sources.delayVendor.sourceId],
      assertionKind: 'interpretation',
      confidence: 'low',
      statement: 'Fictional competing delay explanations remain open',
      draftedAt: p01.extensionProposedAt,
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    expect(isAuthoritativeFinding(interpretations.get(p01.institutionId, 'SYN-CLM-P01-DELAY'))).toBe(false)

    const draft = decisions.draft(p01.actors.facilitator, {
      decisionId: 'SYN-DEC-P01-EXT',
      institutionId: p01.institutionId,
      resourceId: 'SYN-RES-P01-REDESIGN',
      title: 'Fictional CAD 15,000 extension',
      body: 'Fictional extension proposal after threshold change',
      documentVersion: '1',
      draftedAt: p01.extensionProposedAt,
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    expect(isAuthoritativeDecision(draft)).toBe(false)
    expect(() =>
      decisions.adopt(p01.actors.facilitator, {
        decisionId: draft.decisionId,
        adoptedDecisionId: 'SYN-DEC-P01-EXT-ADOPT',
        at: p01.extensionProposedAt,
      }),
    ).toThrow(SageServiceError)

    const question = clear.openQuestion(p01.actors.director, {
      questionId: 'SYN-Q-P01-CLEAR',
      institutionId: p01.institutionId,
      institutionalQuestion: 'Fictional P01 continuity and accountability question',
      accountableOwnerId: p01.actors.director.principalId,
      tier: 2,
      createdAt: p01.extensionProposedAt,
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    expect(question.clearAddsScore).toBe(false)
    expect(question.fictionalLabel).toBe('FICTIONAL')
  })

  it('PS01 executes the professional-services chain with missing spend, variance, contest, and a non-authorizing brief', () => {
    const ps01 = FICTIONAL_PS01_PROFESSIONAL_SERVICES
    const { authority, sources, interpretations, decisions, chains } = stack()
    authority.registerActor(ps01.actors.director)
    authority.registerActor(ps01.actors.reviewer)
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

    chains.open(ps01.actors.director, {
      chainId: 'SYN-CHN-PS01',
      institutionId: ps01.institutionId,
      institutionalObjectiveId: 'SYN-GAP-01',
      mandateRef: ps01.mandate.id,
      interventionId: 'SYN-ENG-01',
      authorizationRef: 'SYN-AUTH-01',
      ownerId: ps01.actors.director.principalId,
      resourceId: 'SYN-ENG-01',
      openedAt: '2026-01-15T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    chains.recordCommitment(ps01.actors.director, {
      chainId: 'SYN-CHN-PS01',
      commitmentId: 'SYN-COM-01',
      resourceRef: 'SYN-RES-PS01',
      ceilingCad: ps01.commitmentCeilingCad,
      at: '2026-01-15T00:00:00Z',
    })
    chains.recordSpend(ps01.actors.director, {
      chainId: 'SYN-CHN-PS01',
      sourceId: ps01.missingSpendSourceId,
      amountCad: null,
      at: '2026-10-01T00:00:00Z',
    })
    chains.recordDeliverable(ps01.actors.director, {
      chainId: 'SYN-CHN-PS01',
      deliverableId: 'SYN-EV-01',
      received: true,
      accepted: true,
      at: '2026-06-30T00:00:00Z',
    })
    chains.recordDeliverable(ps01.actors.director, {
      chainId: 'SYN-CHN-PS01',
      deliverableId: 'SYN-EV-04',
      received: false,
      accepted: false,
      at: '2026-06-30T00:00:00Z',
    })
    chains.recordExpectedMeasure(ps01.actors.director, {
      chainId: 'SYN-CHN-PS01',
      expected: ps01.expectedTurnaroundDays,
      unit: 'days',
      measurementWindow: 'by 2026-09-30',
      at: '2026-01-15T00:00:00Z',
    })
    chains.recordObservedMeasure(ps01.actors.director, {
      chainId: 'SYN-CHN-PS01',
      observedMeasureRef: 'SYN-OBS-01',
      sourceId: ps01.sources.observation.sourceId,
      value: ps01.observedTurnaroundDays,
      unit: 'days',
      at: '2026-10-01T00:00:00Z',
    })
    interpretations.draft(ps01.actors.reviewer, {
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
    interpretations.draft(ps01.actors.reviewer, {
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
    interpretations.challenge({
      actor: ps01.actors.reviewer,
      claimId: 'SYN-INT-01',
      counterClaimId: 'SYN-INT-02',
      commentary: 'Competing interpretations retained; brief neither chooses nor authorizes',
      at: '2026-10-03T00:00:00Z',
    })
    chains.attachInterpretation(ps01.actors.director, { chainId: 'SYN-CHN-PS01', claimId: 'SYN-INT-01' })
    chains.attachInterpretation(ps01.actors.director, { chainId: 'SYN-CHN-PS01', claimId: 'SYN-INT-02' })

    const next = decisions.draft(ps01.actors.reviewer, {
      decisionId: 'SYN-NEXT-01',
      institutionId: ps01.institutionId,
      resourceId: 'SYN-ENG-01',
      title: 'Fictional next decision: change scope, terminate, or separately justify renewal',
      body: 'This brief neither chooses nor authorizes an option',
      documentVersion: '1',
      draftedAt: '2026-10-10T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    chains.setReview(ps01.actors.director, {
      chainId: 'SYN-CHN-PS01',
      reviewDueAt: '2026-10-15T00:00:00Z',
      nextDecisionOwner: ps01.actors.director.principalId,
      nextDecisionId: next.decisionId,
    })

    const brief = chains.executiveBrief(ps01.institutionId, 'SYN-CHN-PS01')
    expect(brief.missingSpendDisplay).toBe('missing')
    expect(brief.causalClaim).toBe(false)
    expect(brief.briefAuthorizes).toBe(false)
    expect(brief.countsOnly).toBe(false)
    expect(brief.mandate).toBe(ps01.mandate.id)
    expect(brief.contest).toMatch(/staffing interruption/)
    expect(brief.contest).toMatch(/knowledge transfer/)
    expect(brief.nextDecision).toMatch(/2026-10-15/)
    expect(ps01.briefAuthorizes).toBe(false)
    expect(ps01.causalClaim).toBe(false)
    expect(chains.get(ps01.institutionId, 'SYN-CHN-PS01').variance?.display).toMatch(/\+4 days/)
    expect(chains.get(ps01.institutionId, 'SYN-CHN-PS01').fictionalLabel).toBe('FICTIONAL')
  })
})
