// ─── @nzila/sage-core — K3 InterpretiveChain ─────────────────────────────────
// Draft vs adopted interpretation. Facilitator and AI notes are non-authoritative.
// Conflicting claims coexist. Lineage is reconstructable. Human adoption required
// for institutional findings. No CLEAR score.

import { conflict, invalidInput, notFound } from './service-errors'
import {
  assertFictionalMark,
  assertNoClearScore,
  cloneJson,
  deny,
  parseUtcTimestamp,
  requireFictionalId,
  requireText,
  SAGE_FICTIONAL_LABEL,
  type SageInstitutionalActorKind,
} from './institutional-common'
import type { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import type {
  SageInstitutionalActor,
  SageInstitutionalAuthorityService,
} from './institutional-authority'
import type { SageSourceAttestationService } from './source-attestation'

export const SAGE_ASSERTION_KINDS = [
  'source_fact',
  'derived',
  'interpretation',
  'facilitator_note',
  'ai_note',
  'reviewer_finding',
  'adopted_finding',
] as const
export type SageAssertionKind = (typeof SAGE_ASSERTION_KINDS)[number]

export const SAGE_INTERPRETIVE_DISPOSITIONS = [
  'draft',
  'challenged',
  'unresolved',
  'adopted',
  'declined',
  'deferred',
  'superseded',
] as const
export type SageInterpretiveDisposition = (typeof SAGE_INTERPRETIVE_DISPOSITIONS)[number]

export type SageLineageEvent = {
  at: string
  actorId: string
  event:
    | 'drafted'
    | 'challenged'
    | 'rebutted'
    | 'marked_unresolved'
    | 'adopted'
    | 'declined'
    | 'deferred'
    | 'superseded'
  note: string
}

export type SageInterpretiveClaim = {
  questionId: string
  claimId: string
  institutionId: string
  sourceIds: readonly string[]
  derivedFrom: readonly string[]
  assertionKind: SageAssertionKind
  confidence: string
  counterClaims: readonly string[]
  reviewerCommentary: string | null
  disposition: SageInterpretiveDisposition
  humanReviewerId: string | null
  decisionRecordId: string | null
  supersededBy: string | null
  uncertainty: string | null
  authorId: string
  authorKind: SageInstitutionalActorKind
  statement: string
  lineage: readonly SageLineageEvent[]
  missingSourceIds: readonly string[]
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageDraftClaimInput = {
  questionId: string
  claimId: string
  institutionId: string
  sourceIds: readonly string[]
  derivedFrom?: readonly string[]
  assertionKind: SageAssertionKind
  confidence: string
  statement: string
  uncertainty?: string | null
  reviewerCommentary?: string | null
  draftedAt: string
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export class SageInterpretiveChainService {
  private readonly claims = new Map<string, SageInterpretiveClaim>()

  constructor(
    private readonly authority: SageInstitutionalAuthorityService,
    private readonly sources: SageSourceAttestationService,
    private readonly holds?: SageInstitutionalLegalHoldRegistry,
  ) {}

  draft(actor: SageInstitutionalActor, input: SageDraftClaimInput): SageInterpretiveClaim {
    assertFictionalMark(input)
    assertNoClearScore(input, 'Interpretive draft')
    if (actor.institutionId !== input.institutionId) {
      deny('Cross-institution interpretive draft refused')
    }
    if (input.assertionKind === 'adopted_finding') {
      deny('Adopted findings cannot be created as drafts')
    }
    parseUtcTimestamp(input.draftedAt, 'draftedAt')
    const claimId = requireFictionalId(input.claimId, 'claimId')
    if (this.claims.has(claimId)) invalidInput('Claim identifier already exists')

    const missingSourceIds: string[] = []
    for (const sourceId of input.sourceIds) {
      const lookup = this.sources.lookup(input.institutionId, sourceId)
      if (lookup.status === 'missing') missingSourceIds.push(sourceId)
    }

    let assertionKind = input.assertionKind
    if (actor.actorKind === 'facilitator') assertionKind = 'facilitator_note'
    if (actor.actorKind === 'ai' || actor.actorKind === 'system') assertionKind = 'ai_note'

    const stored: SageInterpretiveClaim = {
      questionId: requireFictionalId(input.questionId, 'questionId'),
      claimId,
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      sourceIds: input.sourceIds.map((id, i) => requireFictionalId(id, `sourceIds[${i}]`)),
      derivedFrom: (input.derivedFrom ?? []).map((id, i) =>
        requireFictionalId(id, `derivedFrom[${i}]`),
      ),
      assertionKind,
      confidence: requireText(input.confidence, 'confidence'),
      counterClaims: [],
      reviewerCommentary: input.reviewerCommentary ?? null,
      disposition: missingSourceIds.length ? 'unresolved' : 'draft',
      humanReviewerId: null,
      decisionRecordId: null,
      supersededBy: null,
      uncertainty:
        missingSourceIds.length > 0
          ? `Missing sources: ${missingSourceIds.join(', ')}. Narrative not invented.`
          : (input.uncertainty ?? null),
      authorId: actor.principalId,
      authorKind: actor.actorKind,
      statement: requireText(input.statement, 'statement'),
      lineage: [
        {
          at: input.draftedAt,
          actorId: actor.principalId,
          event: 'drafted',
          note:
            actor.actorKind === 'facilitator' || actor.actorKind === 'ai' || actor.actorKind === 'system'
              ? 'Non-authoritative draft; human adoption required'
              : 'Draft interpretation recorded',
        },
      ],
      missingSourceIds,
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    this.claims.set(claimId, stored)
    return cloneJson(stored)
  }

  challenge(input: {
    actor: SageInstitutionalActor
    claimId: string
    counterClaimId: string
    commentary: string
    at: string
  }): SageInterpretiveClaim {
    const claim = this.requireClaim(input.actor.institutionId, input.claimId)
    const counter = this.requireClaim(input.actor.institutionId, input.counterClaimId)
    parseUtcTimestamp(input.at, 'at')
    if (claim.disposition === 'adopted') {
      conflict('Adopted finding must be superseded by a new human decision, not silently rewritten')
    }
    claim.counterClaims = [...new Set([...claim.counterClaims, counter.claimId])]
    counter.counterClaims = [...new Set([...counter.counterClaims, claim.claimId])]
    claim.disposition = 'challenged'
    counter.disposition = counter.disposition === 'adopted' ? counter.disposition : 'challenged'
    claim.reviewerCommentary = requireText(input.commentary, 'commentary')
    claim.lineage = [
      ...claim.lineage,
      {
        at: input.at,
        actorId: input.actor.principalId,
        event: 'challenged',
        note: input.commentary,
      },
    ]
    counter.lineage = [
      ...counter.lineage,
      {
        at: input.at,
        actorId: input.actor.principalId,
        event: 'rebutted',
        note: `Counter-claim linked to ${claim.claimId}`,
      },
    ]
    return cloneJson(claim)
  }

  markUnresolved(input: {
    actor: SageInstitutionalActor
    claimId: string
    uncertainty: string
    at: string
  }): SageInterpretiveClaim {
    const claim = this.requireClaim(input.actor.institutionId, input.claimId)
    parseUtcTimestamp(input.at, 'at')
    claim.disposition = 'unresolved'
    claim.uncertainty = requireText(input.uncertainty, 'uncertainty')
    claim.lineage = [
      ...claim.lineage,
      {
        at: input.at,
        actorId: input.actor.principalId,
        event: 'marked_unresolved',
        note: input.uncertainty,
      },
    ]
    return cloneJson(claim)
  }

  adopt(input: {
    actor: SageInstitutionalActor
    claimId: string
    adoptedClaimId: string
    resourceId: string
    decisionRecordId: string
    at: string
  }): SageInterpretiveClaim {
    const draft = this.requireClaim(input.actor.institutionId, input.claimId)
    if (draft.missingSourceIds.length) {
      deny('Cannot adopt a finding whose required sources are missing')
    }
    this.authority.assertConsequentialAction(input.actor, {
      institutionId: input.actor.institutionId,
      principalId: input.actor.principalId,
      action: 'adopt_interpretation',
      resourceId: input.resourceId,
      commitAt: input.at,
      draftAuthorId: draft.authorId,
      separationOfDuties: true,
    })
    if (input.actor.actorKind !== 'human') {
      deny('Human adoption is required for institutional findings')
    }

    const adoptedId = requireFictionalId(input.adoptedClaimId, 'adoptedClaimId')
    if (this.claims.has(adoptedId)) invalidInput('Adopted claim identifier already exists')

    const adopted: SageInterpretiveClaim = {
      ...cloneJson(draft),
      claimId: adoptedId,
      assertionKind: 'adopted_finding',
      disposition: 'adopted',
      humanReviewerId: input.actor.principalId,
      decisionRecordId: requireFictionalId(input.decisionRecordId, 'decisionRecordId'),
      derivedFrom: [...draft.derivedFrom, draft.claimId],
      lineage: [
        ...draft.lineage,
        {
          at: input.at,
          actorId: input.actor.principalId,
          event: 'adopted',
          note: 'Human adoption under effective mandate; draft remains non-authoritative history',
        },
      ],
    }
    this.claims.set(adoptedId, adopted)
    return cloneJson(adopted)
  }

  supersede(input: {
    actor: SageInstitutionalActor
    claimId: string
    successorClaimId: string
    resourceId: string
    at: string
  }): SageInterpretiveClaim {
    const claim = this.requireClaim(input.actor.institutionId, input.claimId)
    this.requireClaim(input.actor.institutionId, input.successorClaimId)
    this.authority.assertConsequentialAction(input.actor, {
      institutionId: input.actor.institutionId,
      principalId: input.actor.principalId,
      action: 'adopt_interpretation',
      resourceId: input.resourceId,
      commitAt: input.at,
    })
    claim.disposition = 'superseded'
    claim.supersededBy = input.successorClaimId
    claim.lineage = [
      ...claim.lineage,
      {
        at: input.at,
        actorId: input.actor.principalId,
        event: 'superseded',
        note: `Superseded by ${input.successorClaimId}; prior history retained`,
      },
    ]
    return cloneJson(claim)
  }

  reconstructLineage(institutionId: string, claimId: string): {
    claim: SageInterpretiveClaim
    lineage: readonly SageLineageEvent[]
    sources: Array<{ sourceId: string; status: 'found' | 'missing' }>
    counterClaims: readonly SageInterpretiveClaim[]
    authoritative: boolean
  } {
    const claim = this.requireClaim(institutionId, claimId)
    const sources = claim.sourceIds.map((sourceId) => {
      const lookup = this.sources.lookup(institutionId, sourceId)
      return { sourceId, status: lookup.status }
    })
    const counterClaims = claim.counterClaims
      .map((id) => this.claims.get(id))
      .filter((c): c is SageInterpretiveClaim => !!c)
      .map(cloneJson)
    return {
      claim: cloneJson(claim),
      lineage: cloneJson(claim.lineage),
      sources,
      counterClaims,
      authoritative: claim.assertionKind === 'adopted_finding' && claim.disposition === 'adopted',
    }
  }

  listOpenConflicts(institutionId: string, questionId: string): SageInterpretiveClaim[] {
    return [...this.claims.values()]
      .filter(
        (c) =>
          c.institutionId === institutionId &&
          c.questionId === questionId &&
          (c.disposition === 'challenged' || c.disposition === 'unresolved' || c.counterClaims.length > 0) &&
          c.disposition !== 'superseded',
      )
      .map(cloneJson)
  }

  destroy(institutionId: string, claimId: string): void {
    this.holds?.assertDestroyAllowed(institutionId, 'interpretive_claim', claimId)
    this.requireClaim(institutionId, claimId)
    this.claims.delete(claimId)
  }

  rewriteStatement(institutionId: string, claimId: string, statement: string): void {
    this.holds?.assertRewriteAllowed(institutionId, 'interpretive_claim', claimId)
    const claim = this.requireClaim(institutionId, claimId)
    claim.statement = statement
  }

  get(institutionId: string, claimId: string): SageInterpretiveClaim {
    return cloneJson(this.requireClaim(institutionId, claimId))
  }

  list(institutionId: string): SageInterpretiveClaim[] {
    return [...this.claims.values()]
      .filter((claim) => claim.institutionId === institutionId)
      .map(cloneJson)
  }

  snapshot(): SageInterpretiveClaim[] {
    return [...this.claims.values()].map(cloneJson)
  }

  restore(claims: readonly SageInterpretiveClaim[]): void {
    this.claims.clear()
    for (const claim of claims) this.claims.set(claim.claimId, cloneJson(claim))
  }

  private requireClaim(institutionId: string, claimId: string): SageInterpretiveClaim {
    const claim = this.claims.get(claimId)
    if (!claim) notFound('Interpretive claim')
    if (claim.institutionId !== institutionId) notFound('Interpretive claim')
    return claim
  }
}

export function claimHasRequiredFields(claim: SageInterpretiveClaim): boolean {
  const required: (keyof SageInterpretiveClaim)[] = [
    'questionId',
    'claimId',
    'sourceIds',
    'derivedFrom',
    'assertionKind',
    'confidence',
    'counterClaims',
    'reviewerCommentary',
    'disposition',
    'humanReviewerId',
    'decisionRecordId',
    'supersededBy',
    'uncertainty',
  ]
  return required.every((key) => key in claim)
}

export function isAuthoritativeFinding(claim: SageInterpretiveClaim): boolean {
  return claim.assertionKind === 'adopted_finding' && claim.disposition === 'adopted'
}
