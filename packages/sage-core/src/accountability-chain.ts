// ─── @nzila/sage-core — K5 AccountabilityChain ──────────────────────────────
// Intervention and resource lineage, observed measures, and uncertainty.
// Missing spend is shown as missing. Variance is not a causal claim.
// Historical mandate and current threshold remain distinct (P01).

import { invalidInput, notFound } from './service-errors'
import {
  assertFictionalMark,
  assertNoClearScore,
  cloneJson,
  deny,
  parseUtcTimestamp,
  requireFictionalId,
  requireText,
  SAGE_FICTIONAL_LABEL,
} from './institutional-common'
import type { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import type {
  SageInstitutionalActor,
  SageInstitutionalAuthorityService,
} from './institutional-authority'
import type { SageSourceAttestationService } from './source-attestation'
import type { SageInterpretiveChainService } from './interpretive-chain'
import type { SageDecisionAndAdoptionService } from './decision-adoption'

export const SAGE_SPEND_STATES = ['observed', 'missing'] as const
export type SageSpendState = (typeof SAGE_SPEND_STATES)[number]

export const SAGE_MEASURE_STATES = ['observed', 'missing'] as const
export type SageMeasureState = (typeof SAGE_MEASURE_STATES)[number]

export type SageObservedSpend =
  | { state: 'observed'; amountCad: number; sourceId: string }
  | { state: 'missing'; amountCad: null; sourceId: string; invented: false; withinBudgetInferred: false }

export type SageObservedMeasure =
  | { state: 'observed'; value: number; unit: string; sourceId: string }
  | { state: 'missing'; value: null; unit: string; sourceId: string; invented: false }

export type SageVarianceReport = {
  expected: number
  observed: number | null
  delta: number | null
  percentAboveTarget: number | null
  unit: string
  display: string
  causalClaim: false
  causalAttribution: null
  consultantCausedDelay: false
}

export type SageAccountabilityInterpretation = {
  claimId: string
  statement: string
  disposition: string
  authoritative: false
}

export type SageAccountabilityChain = {
  chainId: string
  institutionId: string
  institutionalObjectiveId: string
  mandateRef: string
  interventionId: string
  authorizationRef: string
  commitmentId: string | null
  resourceRef: string | null
  commitmentCeilingCad: number | null
  actualSpend: SageObservedSpend
  expectedMeasure: number | null
  expectedMeasureUnit: string | null
  observedMeasureRef: string | null
  observedMeasure: SageObservedMeasure | null
  measurementWindow: string | null
  variance: SageVarianceReport | null
  interpretations: readonly SageAccountabilityInterpretation[]
  reviewDueAt: string | null
  nextDecisionOwner: string | null
  resolution: string | null
  closeoutEvidence: string | null
  nextDecisionId: string | null
  deliverableIds: readonly string[]
  missingDeliverableIds: readonly string[]
  ownerId: string
  interventionHistory: readonly { at: string; actorId: string; note: string }[]
  staleSourceIds: readonly string[]
  ownerRequestIds: readonly string[]
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageAccountabilityOpenInput = {
  chainId: string
  institutionId: string
  institutionalObjectiveId: string
  mandateRef: string
  interventionId: string
  authorizationRef: string
  ownerId: string
  resourceId: string
  openedAt: string
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageExecutiveBrief = {
  chainId: string
  institutionId: string
  mandate: string
  resources: string
  outcomes: string
  contest: string
  nextDecision: string
  missingSpendDisplay: string
  varianceDisplay: string
  causalClaim: false
  briefAuthorizes: false
  countsOnly: false
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageP01ThresholdEvaluation = {
  historicApprovalCad: number
  historicMandateId: string
  historicApprovalAt: string
  historicMandateValid: boolean
  historicApprovalRewritten: false
  currentThresholdCad: number
  proposedExtensionCad: number
  combinedCommitmentCad: number
  currentMandateId: string
  currentMandateEffective: boolean
  exceedsCurrentThreshold: boolean
  automaticApproval: false
  executiveMustDecide: true
}

export class SageAccountabilityChainService {
  private readonly chains = new Map<string, SageAccountabilityChain>()

  constructor(
    private readonly authority: SageInstitutionalAuthorityService,
    private readonly sources: SageSourceAttestationService,
    private readonly interpretations: SageInterpretiveChainService,
    private readonly decisions: SageDecisionAndAdoptionService,
    private readonly holds?: SageInstitutionalLegalHoldRegistry,
  ) {}

  open(actor: SageInstitutionalActor, input: SageAccountabilityOpenInput): SageAccountabilityChain {
    assertFictionalMark(input)
    assertNoClearScore(input, 'Accountability chain')
    parseUtcTimestamp(input.openedAt, 'openedAt')
    this.authority.assertConsequentialAction(actor, {
      institutionId: input.institutionId,
      principalId: actor.principalId,
      action: 'authorize_intervention',
      resourceId: input.resourceId,
      commitAt: input.openedAt,
    })
    const mandate = this.authority.getMandate(requireFictionalId(input.mandateRef, 'mandateRef'))
    if (mandate.institutionId !== input.institutionId) {
      deny('Accountability chain mandate must belong to the same institution')
    }
    const chainId = requireFictionalId(input.chainId, 'chainId')
    if (this.chains.has(chainId)) invalidInput('Accountability chain identifier already exists')
    const stored: SageAccountabilityChain = {
      chainId,
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      institutionalObjectiveId: requireFictionalId(input.institutionalObjectiveId, 'institutionalObjectiveId'),
      mandateRef: mandate.id,
      interventionId: requireFictionalId(input.interventionId, 'interventionId'),
      authorizationRef: requireFictionalId(input.authorizationRef, 'authorizationRef'),
      commitmentId: null,
      resourceRef: null,
      commitmentCeilingCad: null,
      actualSpend: {
        state: 'missing',
        amountCad: null,
        sourceId: 'SYN-SRC-UNSET-SPEND',
        invented: false,
        withinBudgetInferred: false,
      },
      expectedMeasure: null,
      expectedMeasureUnit: null,
      observedMeasureRef: null,
      observedMeasure: null,
      measurementWindow: null,
      variance: null,
      interpretations: [],
      reviewDueAt: null,
      nextDecisionOwner: actor.principalId,
      resolution: null,
      closeoutEvidence: null,
      nextDecisionId: null,
      deliverableIds: [],
      missingDeliverableIds: [],
      ownerId: requireFictionalId(input.ownerId, 'ownerId'),
      interventionHistory: [
        {
          at: input.openedAt,
          actorId: actor.principalId,
          note: 'Intervention authorized under attested mandate; chain opened',
        },
      ],
      staleSourceIds: [],
      ownerRequestIds: [],
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    this.chains.set(chainId, stored)
    return cloneJson(stored)
  }

  recordCommitment(
    actor: SageInstitutionalActor,
    input: {
      chainId: string
      commitmentId: string
      resourceRef: string
      ceilingCad: number
      at: string
    },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    parseUtcTimestamp(input.at, 'at')
    if (!Number.isFinite(input.ceilingCad) || input.ceilingCad < 0) {
      invalidInput('Commitment ceiling must be a non-negative amount')
    }
    chain.commitmentId = requireFictionalId(input.commitmentId, 'commitmentId')
    chain.resourceRef = requireFictionalId(input.resourceRef, 'resourceRef')
    chain.commitmentCeilingCad = input.ceilingCad
    chain.interventionHistory = [
      ...chain.interventionHistory,
      {
        at: input.at,
        actorId: actor.principalId,
        note: `Commitment ${chain.commitmentId} recorded; ceiling is not actual spend`,
      },
    ]
    return cloneJson(chain)
  }

  recordSpend(
    actor: SageInstitutionalActor,
    input: {
      chainId: string
      sourceId: string
      amountCad?: number | null
      at: string
    },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    parseUtcTimestamp(input.at, 'at')
    const sourceId = requireFictionalId(input.sourceId, 'sourceId')
    const lookup = this.sources.lookup(chain.institutionId, sourceId)
    if (lookup.status === 'missing' || input.amountCad === undefined || input.amountCad === null) {
      if (lookup.status !== 'missing' && (input.amountCad === undefined || input.amountCad === null)) {
        // Source may exist as a commitment record; absent spend still stays missing.
      }
      chain.actualSpend = {
        state: 'missing',
        amountCad: null,
        sourceId,
        invented: false,
        withinBudgetInferred: false,
      }
      chain.interventionHistory = [
        ...chain.interventionHistory,
        {
          at: input.at,
          actorId: actor.principalId,
          note: 'Actual spend missing; within-budget not inferred from commitment ceiling',
        },
      ]
      return cloneJson(chain)
    }
    if (!Number.isFinite(input.amountCad) || input.amountCad < 0) {
      invalidInput('Observed spend must be a non-negative amount')
    }
    chain.actualSpend = { state: 'observed', amountCad: input.amountCad, sourceId }
    return cloneJson(chain)
  }

  recordDeliverable(
    actor: SageInstitutionalActor,
    input: { chainId: string; deliverableId: string; received: boolean; accepted: boolean; at: string },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    parseUtcTimestamp(input.at, 'at')
    const deliverableId = requireFictionalId(input.deliverableId, 'deliverableId')
    if (input.received && !input.accepted) {
      chain.missingDeliverableIds = [...new Set([...chain.missingDeliverableIds, deliverableId])]
      chain.interventionHistory = [
        ...chain.interventionHistory,
        {
          at: input.at,
          actorId: actor.principalId,
          note: `${deliverableId}: received, acceptance unproven; open evidence task remains`,
        },
      ]
    } else if (!input.received) {
      chain.missingDeliverableIds = [...new Set([...chain.missingDeliverableIds, deliverableId])]
    } else {
      chain.deliverableIds = [...new Set([...chain.deliverableIds, deliverableId])]
    }
    return cloneJson(chain)
  }

  recordExpectedMeasure(
    actor: SageInstitutionalActor,
    input: { chainId: string; expected: number; unit: string; measurementWindow: string; at: string },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    parseUtcTimestamp(input.at, 'at')
    chain.expectedMeasure = input.expected
    chain.expectedMeasureUnit = requireText(input.unit, 'unit')
    chain.measurementWindow = requireText(input.measurementWindow, 'measurementWindow')
    return cloneJson(chain)
  }

  recordObservedMeasure(
    actor: SageInstitutionalActor,
    input: {
      chainId: string
      observedMeasureRef: string
      sourceId: string
      value?: number | null
      unit: string
      at: string
    },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    parseUtcTimestamp(input.at, 'at')
    const sourceId = requireFictionalId(input.sourceId, 'sourceId')
    const lookup = this.sources.lookup(chain.institutionId, sourceId)
    chain.observedMeasureRef = requireFictionalId(input.observedMeasureRef, 'observedMeasureRef')
    if (lookup.status === 'missing' || input.value === undefined || input.value === null) {
      chain.observedMeasure = {
        state: 'missing',
        value: null,
        unit: requireText(input.unit, 'unit'),
        sourceId,
        invented: false,
      }
      chain.variance = null
      return cloneJson(chain)
    }
    chain.observedMeasure = {
      state: 'observed',
      value: input.value,
      unit: requireText(input.unit, 'unit'),
      sourceId,
    }
    chain.variance = this.computeVariance(chain)
    return cloneJson(chain)
  }

  attachInterpretation(
    actor: SageInstitutionalActor,
    input: { chainId: string; claimId: string },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    const claim = this.interpretations.get(chain.institutionId, input.claimId)
    chain.interpretations = [
      ...chain.interpretations.filter((item) => item.claimId !== claim.claimId),
      {
        claimId: claim.claimId,
        statement: claim.statement,
        disposition: claim.disposition,
        authoritative: false,
      },
    ]
    return cloneJson(chain)
  }

  markStaleEvidence(
    actor: SageInstitutionalActor,
    input: { chainId: string; sourceId: string; ownerRequestId: string; at: string },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    parseUtcTimestamp(input.at, 'at')
    const sourceId = requireFictionalId(input.sourceId, 'sourceId')
    const lookup = this.sources.lookup(chain.institutionId, sourceId)
    if (lookup.status === 'found' && lookup.source.independentlyAttested) {
      deny('A currently attested source is not stale')
    }
    chain.staleSourceIds = [...new Set([...chain.staleSourceIds, sourceId])]
    chain.ownerRequestIds = [
      ...new Set([...chain.ownerRequestIds, requireFictionalId(input.ownerRequestId, 'ownerRequestId')]),
    ]
    chain.resolution = 'unresolved'
    chain.interventionHistory = [
      ...chain.interventionHistory,
      {
        at: input.at,
        actorId: actor.principalId,
        note: `Stale evidence ${sourceId} marked unresolved; owner request opened; not promoted to verified`,
      },
    ]
    return cloneJson(chain)
  }

  setReview(
    actor: SageInstitutionalActor,
    input: { chainId: string; reviewDueAt: string; nextDecisionOwner: string; nextDecisionId?: string },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    parseUtcTimestamp(input.reviewDueAt, 'reviewDueAt')
    chain.reviewDueAt = input.reviewDueAt
    chain.nextDecisionOwner = requireFictionalId(input.nextDecisionOwner, 'nextDecisionOwner')
    if (input.nextDecisionId) {
      const decision = this.decisions.get(chain.institutionId, input.nextDecisionId)
      chain.nextDecisionId = decision.decisionId
    }
    return cloneJson(chain)
  }

  closeout(
    actor: SageInstitutionalActor,
    input: { chainId: string; resolution: string; closeoutEvidence: string; at: string; resourceId: string },
  ): SageAccountabilityChain {
    const chain = this.requireChain(actor.institutionId, input.chainId)
    this.authority.assertConsequentialAction(actor, {
      institutionId: actor.institutionId,
      principalId: actor.principalId,
      action: 'ratify',
      resourceId: input.resourceId,
      commitAt: input.at,
    })
    chain.resolution = requireText(input.resolution, 'resolution')
    chain.closeoutEvidence = requireText(input.closeoutEvidence, 'closeoutEvidence')
    return cloneJson(chain)
  }

  executiveBrief(institutionId: string, chainId: string): SageExecutiveBrief {
    const chain = this.requireChain(institutionId, chainId)
    if (
      !chain.mandateRef ||
      chain.commitmentCeilingCad === null ||
      !chain.observedMeasure ||
      chain.interpretations.length === 0 ||
      !chain.nextDecisionOwner
    ) {
      deny(
        'Executive brief cannot be accepted from counts alone; it must answer mandate, resources, outcomes, contest, and next decision',
      )
    }
    const spendDisplay =
      chain.actualSpend.state === 'missing' ? 'missing' : `CAD ${chain.actualSpend.amountCad}`
    const varianceDisplay = chain.variance?.display ?? 'observation missing; variance not computed'
    return {
      chainId: chain.chainId,
      institutionId: chain.institutionId,
      mandate: chain.mandateRef,
      resources: `commitment ${chain.commitmentId}; ceiling CAD ${chain.commitmentCeilingCad}; actual spend ${spendDisplay}`,
      outcomes: chain.variance
        ? `expected ${chain.expectedMeasure} ${chain.expectedMeasureUnit}; observed ${chain.observedMeasure.state === 'observed' ? chain.observedMeasure.value : 'missing'}`
        : 'observed measure missing',
      contest: chain.interpretations.map((item) => item.statement).join(' | '),
      nextDecision: `review due ${chain.reviewDueAt}; next owner ${chain.nextDecisionOwner}`,
      missingSpendDisplay: spendDisplay,
      varianceDisplay,
      causalClaim: false,
      briefAuthorizes: false,
      countsOnly: false,
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
  }

  rejectCountsOnlyBrief(counts: { deliverableCount: number; observationCount: number }): never {
    void counts
    deny(
      'Counts-only brief fails acceptance because it cannot answer mandate, resources, outcomes, contest, and next decision',
    )
  }

  evaluateP01Threshold(
    actor: SageInstitutionalActor,
    input: {
      historicMandateId: string
      historicApprovalAt: string
      historicApprovalCad: number
      currentMandateId: string
      currentThresholdCad: number
      proposedExtensionCad: number
      proposedAt: string
      institutionId: string
      resourceId: string
    },
  ): SageP01ThresholdEvaluation {
    const historic = this.authority.evaluateHistoricalMandate(input.historicMandateId, input.historicApprovalAt)
    const currentHistoricAtProposal = this.authority.evaluateHistoricalMandate(
      input.historicMandateId,
      input.proposedAt,
    )
    if (currentHistoricAtProposal.historicallyValid) {
      deny('Historic mandate must not authorize a new action after it is no longer effective')
    }
    let currentMandateEffective = false
    try {
      this.authority.assertConsequentialAction(actor, {
        institutionId: input.institutionId,
        principalId: actor.principalId,
        action: 'ratify',
        resourceId: input.resourceId,
        commitAt: input.proposedAt,
      })
      currentMandateEffective = true
    } catch {
      currentMandateEffective = false
    }
    const combined = input.historicApprovalCad + input.proposedExtensionCad
    return {
      historicApprovalCad: input.historicApprovalCad,
      historicMandateId: input.historicMandateId,
      historicApprovalAt: input.historicApprovalAt,
      historicMandateValid: historic.historicallyValid,
      historicApprovalRewritten: false,
      currentThresholdCad: input.currentThresholdCad,
      proposedExtensionCad: input.proposedExtensionCad,
      combinedCommitmentCad: combined,
      currentMandateId: input.currentMandateId,
      currentMandateEffective,
      exceedsCurrentThreshold: combined > input.currentThresholdCad,
      automaticApproval: false,
      executiveMustDecide: true,
    }
  }

  get(institutionId: string, chainId: string): SageAccountabilityChain {
    return cloneJson(this.requireChain(institutionId, chainId))
  }

  list(institutionId: string): SageAccountabilityChain[] {
    return [...this.chains.values()]
      .filter((chain) => chain.institutionId === institutionId)
      .map(cloneJson)
  }

  snapshot(): SageAccountabilityChain[] {
    return [...this.chains.values()].map(cloneJson)
  }

  restore(chains: readonly SageAccountabilityChain[]): void {
    this.chains.clear()
    for (const chain of chains) this.chains.set(chain.chainId, cloneJson(chain))
  }

  destroy(institutionId: string, chainId: string): void {
    this.holds?.assertDestroyAllowed(institutionId, 'accountability_chain', chainId)
    this.requireChain(institutionId, chainId)
    this.chains.delete(chainId)
  }

  private computeVariance(chain: SageAccountabilityChain): SageVarianceReport | null {
    if (chain.expectedMeasure === null || !chain.observedMeasure || chain.observedMeasure.state !== 'observed') {
      return null
    }
    const expected = chain.expectedMeasure
    const observed = chain.observedMeasure.value
    const delta = observed - expected
    const percentAboveTarget = expected === 0 ? null : Math.round((delta / expected) * 100)
    const unit = chain.expectedMeasureUnit ?? chain.observedMeasure.unit
    const sign = delta > 0 ? '+' : ''
    return {
      expected,
      observed,
      delta,
      percentAboveTarget,
      unit,
      display: `${sign}${delta} ${unit}${percentAboveTarget === null ? '' : ` (${percentAboveTarget}% above target)`}; variance is not a causal claim`,
      causalClaim: false,
      causalAttribution: null,
      consultantCausedDelay: false,
    }
  }

  private requireChain(institutionId: string, chainId: string): SageAccountabilityChain {
    const chain = this.chains.get(chainId)
    if (!chain) notFound('Accountability chain')
    if (chain.institutionId !== institutionId) notFound('Accountability chain')
    return chain
  }
}

export function accountabilityChainHasRequiredFields(chain: SageAccountabilityChain): boolean {
  const required: (keyof SageAccountabilityChain)[] = [
    'institutionalObjectiveId',
    'mandateRef',
    'interventionId',
    'authorizationRef',
    'commitmentId',
    'resourceRef',
    'expectedMeasure',
    'observedMeasureRef',
    'measurementWindow',
    'variance',
    'interpretations',
    'reviewDueAt',
    'nextDecisionOwner',
    'resolution',
    'closeoutEvidence',
  ]
  // nextDecisionId is additive lineage; contract fields above remain required.
  return required.every((key) => key in chain)
}

export function spendDisplay(spend: SageObservedSpend): string {
  return spend.state === 'missing' ? 'missing' : String(spend.amountCad)
}
