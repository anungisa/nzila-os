// ─── @nzila/sage-core — K4 DecisionAndAdoption ──────────────────────────────
// Drafts, AI synthesis, and facilitator notes remain non-authoritative.
// Institutional adoption requires a competent human mandate from K1.
// Adopted, declined, disputed, and superseded remain distinct dispositions.

import { canonicalJsonStringify, sha256Hex } from './export-scope'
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

export const SAGE_DECISION_DISPOSITIONS = [
  'draft',
  'proposed',
  'reviewed',
  'adopted',
  'declined',
  'deferred',
  'disputed',
  'superseded',
  'corrected',
  'withdrawn',
] as const
export type SageDecisionDisposition = (typeof SAGE_DECISION_DISPOSITIONS)[number]

export const SAGE_DECISION_DRAFT_KINDS = [
  'human_draft',
  'facilitator_note',
  'ai_synthesis',
  'system_draft',
] as const
export type SageDecisionDraftKind = (typeof SAGE_DECISION_DRAFT_KINDS)[number]

export type SageDecisionEvent = {
  at: string
  actorId: string
  actorKind: SageInstitutionalActorKind
  event:
    | 'drafted'
    | 'proposed'
    | 'reviewed'
    | 'adopted'
    | 'declined'
    | 'deferred'
    | 'disputed'
    | 'superseded'
    | 'corrected'
    | 'withdrawn'
  note: string
  mandateId: string | null
}

export type SageInstitutionalDecisionRecord = {
  decisionId: string
  institutionId: string
  resourceId: string
  title: string
  body: string
  documentVersion: string
  documentHash: string
  draftKind: SageDecisionDraftKind
  authorId: string
  authorKind: SageInstitutionalActorKind
  disposition: SageDecisionDisposition
  authoritative: boolean
  humanReviewerId: string | null
  mandateId: string | null
  predecessorDecisionId: string | null
  supersededBy: string | null
  declineReason: string | null
  futureReviewContext: string | null
  references: readonly string[]
  eventLog: readonly SageDecisionEvent[]
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageDecisionDraftInput = {
  decisionId: string
  institutionId: string
  resourceId: string
  title: string
  body: string
  documentVersion: string
  references?: readonly string[]
  draftedAt: string
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

function draftKindFor(actor: SageInstitutionalActor): SageDecisionDraftKind {
  if (actor.actorKind === 'facilitator') return 'facilitator_note'
  if (actor.actorKind === 'ai') return 'ai_synthesis'
  if (actor.actorKind === 'system') return 'system_draft'
  return 'human_draft'
}

function hashDocument(title: string, body: string, documentVersion: string): string {
  return sha256Hex(canonicalJsonStringify({ title, body, documentVersion }))
}

export class SageDecisionAndAdoptionService {
  private readonly decisions = new Map<string, SageInstitutionalDecisionRecord>()

  constructor(
    private readonly authority: SageInstitutionalAuthorityService,
    private readonly holds?: SageInstitutionalLegalHoldRegistry,
  ) {}

  draft(actor: SageInstitutionalActor, input: SageDecisionDraftInput): SageInstitutionalDecisionRecord {
    assertFictionalMark(input)
    assertNoClearScore(input, 'Decision draft')
    if (actor.institutionId !== input.institutionId) {
      deny('Cross-institution decision draft refused')
    }
    parseUtcTimestamp(input.draftedAt, 'draftedAt')
    const decisionId = requireFictionalId(input.decisionId, 'decisionId')
    if (this.decisions.has(decisionId)) invalidInput('Decision identifier already exists')
    const title = requireText(input.title, 'title')
    const body = requireText(input.body, 'body')
    const documentVersion = requireText(input.documentVersion, 'documentVersion')
    const stored: SageInstitutionalDecisionRecord = {
      decisionId,
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      resourceId: requireFictionalId(input.resourceId, 'resourceId'),
      title,
      body,
      documentVersion,
      documentHash: hashDocument(title, body, documentVersion),
      draftKind: draftKindFor(actor),
      authorId: actor.principalId,
      authorKind: actor.actorKind,
      disposition: 'draft',
      authoritative: false,
      humanReviewerId: null,
      mandateId: null,
      predecessorDecisionId: null,
      supersededBy: null,
      declineReason: null,
      futureReviewContext: null,
      references: (input.references ?? []).map((id, i) => requireFictionalId(id, `references[${i}]`)),
      eventLog: [
        {
          at: input.draftedAt,
          actorId: actor.principalId,
          actorKind: actor.actorKind,
          event: 'drafted',
          note: 'Non-authoritative draft; institutional adoption requires a competent human mandate',
          mandateId: null,
        },
      ],
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    this.decisions.set(decisionId, stored)
    return cloneJson(stored)
  }

  propose(actor: SageInstitutionalActor, decisionId: string, at: string): SageInstitutionalDecisionRecord {
    const decision = this.requireDecision(actor.institutionId, decisionId)
    this.assertMutableDraft(decision)
    parseUtcTimestamp(at, 'at')
    decision.disposition = 'proposed'
    this.append(decision, actor, 'proposed', at, 'Draft proposed for institutional review', null)
    return cloneJson(decision)
  }

  review(
    actor: SageInstitutionalActor,
    input: { decisionId: string; at: string; commentary: string },
  ): SageInstitutionalDecisionRecord {
    const decision = this.requireDecision(actor.institutionId, input.decisionId)
    if (decision.disposition !== 'proposed' && decision.disposition !== 'draft') {
      conflict('Only a draft or proposed decision can be reviewed')
    }
    if (actor.actorKind !== 'human') {
      deny('Review of an institutional decision requires a human actor')
    }
    parseUtcTimestamp(input.at, 'at')
    decision.disposition = 'reviewed'
    decision.humanReviewerId = actor.principalId
    this.append(decision, actor, 'reviewed', input.at, requireText(input.commentary, 'commentary'), null)
    return cloneJson(decision)
  }

  adopt(
    actor: SageInstitutionalActor,
    input: {
      decisionId: string
      adoptedDecisionId: string
      at: string
      expectedDocumentHash?: string
    },
  ): SageInstitutionalDecisionRecord {
    return this.transitionWithMandate(actor, input.decisionId, input.at, 'adopt', (decision, mandateId) => {
      this.assertHash(decision, input.expectedDocumentHash)
      const adoptedId = requireFictionalId(input.adoptedDecisionId, 'adoptedDecisionId')
      if (this.decisions.has(adoptedId)) invalidInput('Adopted decision identifier already exists')
      const adopted: SageInstitutionalDecisionRecord = {
        ...cloneJson(decision),
        decisionId: adoptedId,
        disposition: 'adopted',
        authoritative: true,
        humanReviewerId: actor.principalId,
        mandateId,
        predecessorDecisionId: decision.decisionId,
        eventLog: [
          ...decision.eventLog,
          {
            at: input.at,
            actorId: actor.principalId,
            actorKind: actor.actorKind,
            event: 'adopted',
            note: 'Human adoption under effective K1 mandate; draft remains non-authoritative history',
            mandateId,
          },
        ],
      }
      this.decisions.set(adoptedId, adopted)
      return adopted
    })
  }

  decline(
    actor: SageInstitutionalActor,
    input: {
      decisionId: string
      declinedDecisionId: string
      at: string
      reason: string
      futureReviewContext: string
    },
  ): SageInstitutionalDecisionRecord {
    return this.transitionWithMandate(actor, input.decisionId, input.at, 'adopt', (decision, mandateId) => {
      const declinedId = requireFictionalId(input.declinedDecisionId, 'declinedDecisionId')
      if (this.decisions.has(declinedId)) invalidInput('Declined decision identifier already exists')
      const declined: SageInstitutionalDecisionRecord = {
        ...cloneJson(decision),
        decisionId: declinedId,
        disposition: 'declined',
        authoritative: true,
        humanReviewerId: actor.principalId,
        mandateId,
        predecessorDecisionId: decision.decisionId,
        declineReason: requireText(input.reason, 'reason'),
        futureReviewContext: requireText(input.futureReviewContext, 'futureReviewContext'),
        eventLog: [
          ...decision.eventLog,
          {
            at: input.at,
            actorId: actor.principalId,
            actorKind: actor.actorKind,
            event: 'declined',
            note: `Declined: ${input.reason}. Future review: ${input.futureReviewContext}`,
            mandateId,
          },
        ],
      }
      this.decisions.set(declinedId, declined)
      return declined
    })
  }

  defer(
    actor: SageInstitutionalActor,
    input: { decisionId: string; at: string; reason: string; reviewDueAt: string },
  ): SageInstitutionalDecisionRecord {
    return this.transitionWithMandate(actor, input.decisionId, input.at, 'adopt', (decision, mandateId) => {
      parseUtcTimestamp(input.reviewDueAt, 'reviewDueAt')
      decision.disposition = 'deferred'
      decision.authoritative = false
      decision.humanReviewerId = actor.principalId
      decision.mandateId = mandateId
      decision.futureReviewContext = `${requireText(input.reason, 'reason')}; review due ${input.reviewDueAt}`
      this.append(
        decision,
        actor,
        'deferred',
        input.at,
        `Honest deferral recorded; deferral is not adoption. ${decision.futureReviewContext}`,
        mandateId,
      )
      return decision
    })
  }

  dispute(
    actor: SageInstitutionalActor,
    input: { decisionId: string; at: string; commentary: string },
  ): SageInstitutionalDecisionRecord {
    const decision = this.requireDecision(actor.institutionId, input.decisionId)
    if (decision.disposition === 'superseded') {
      conflict('A superseded decision cannot be silently reopened; record a new human decision')
    }
    if (actor.actorKind !== 'human') {
      deny('A dispute requires a human actor')
    }
    parseUtcTimestamp(input.at, 'at')
    decision.disposition = 'disputed'
    decision.authoritative = false
    this.append(decision, actor, 'disputed', input.at, requireText(input.commentary, 'commentary'), null)
    return cloneJson(decision)
  }

  supersede(
    actor: SageInstitutionalActor,
    input: {
      decisionId: string
      successorDecisionId: string
      at: string
    },
  ): SageInstitutionalDecisionRecord {
    this.requireDecision(actor.institutionId, input.decisionId)
    const successor = this.requireDecision(actor.institutionId, input.successorDecisionId)
    if (successor.disposition !== 'adopted' && successor.disposition !== 'declined') {
      deny('Supersession requires a later adopted or declined human decision')
    }
    return this.transitionWithMandate(
      actor,
      input.decisionId,
      input.at,
      'adopt',
      (decision, mandateId) => {
        decision.disposition = 'superseded'
        decision.authoritative = false
        decision.supersededBy = successor.decisionId
        this.append(
          decision,
          actor,
          'superseded',
          input.at,
          `Superseded by ${successor.decisionId}; prior history retained`,
          mandateId,
        )
        return decision
      },
      { allowRecordedDisposition: true },
    )
  }

  /**
   * T05: a later proposal cannot silently replace a recorded rejection.
   */
  replaceDeclined(actor: SageInstitutionalActor, declinedDecisionId: string): never {
    this.requireDecision(actor.institutionId, declinedDecisionId)
    deny('A declined decision cannot be silently replaced; preserve rejection, reasons, and future review context')
  }

  reconstructLineage(institutionId: string, decisionId: string): {
    decision: SageInstitutionalDecisionRecord
    eventLog: readonly SageDecisionEvent[]
    predecessor: SageInstitutionalDecisionRecord | null
    successor: SageInstitutionalDecisionRecord | null
  } {
    const decision = this.requireDecision(institutionId, decisionId)
    const predecessor = decision.predecessorDecisionId
      ? this.decisions.get(decision.predecessorDecisionId) ?? null
      : null
    const successor = decision.supersededBy ? this.decisions.get(decision.supersededBy) ?? null : null
    return {
      decision: cloneJson(decision),
      eventLog: cloneJson(decision.eventLog),
      predecessor: predecessor ? cloneJson(predecessor) : null,
      successor: successor ? cloneJson(successor) : null,
    }
  }

  get(institutionId: string, decisionId: string): SageInstitutionalDecisionRecord {
    return cloneJson(this.requireDecision(institutionId, decisionId))
  }

  list(institutionId: string): SageInstitutionalDecisionRecord[] {
    return [...this.decisions.values()]
      .filter((decision) => decision.institutionId === institutionId)
      .map(cloneJson)
  }

  snapshot(): SageInstitutionalDecisionRecord[] {
    return [...this.decisions.values()].map(cloneJson)
  }

  restore(decisions: readonly SageInstitutionalDecisionRecord[]): void {
    this.decisions.clear()
    for (const decision of decisions) this.decisions.set(decision.decisionId, cloneJson(decision))
  }

  destroy(institutionId: string, decisionId: string): void {
    this.holds?.assertDestroyAllowed(institutionId, 'decision', decisionId)
    this.requireDecision(institutionId, decisionId)
    this.decisions.delete(decisionId)
  }

  rewriteBody(institutionId: string, decisionId: string, body: string): void {
    this.holds?.assertRewriteAllowed(institutionId, 'decision', decisionId)
    const decision = this.requireDecision(institutionId, decisionId)
    if (decision.disposition === 'adopted' || decision.disposition === 'declined') {
      conflict('Adopted or declined decisions cannot be silently rewritten')
    }
    decision.body = requireText(body, 'body')
    decision.documentHash = hashDocument(decision.title, decision.body, decision.documentVersion)
  }

  private transitionWithMandate(
    actor: SageInstitutionalActor,
    decisionId: string,
    at: string,
    action: 'adopt',
    write: (decision: SageInstitutionalDecisionRecord, mandateId: string) => SageInstitutionalDecisionRecord,
    options?: { allowRecordedDisposition?: boolean },
  ): SageInstitutionalDecisionRecord {
    const decision = this.requireDecision(actor.institutionId, decisionId)
    parseUtcTimestamp(at, 'at')
    if (
      !options?.allowRecordedDisposition &&
      (decision.disposition === 'declined' || decision.disposition === 'adopted')
    ) {
      conflict('A recorded institutional disposition cannot be silently replaced')
    }
    if (decision.disposition === 'superseded') {
      conflict('A superseded decision cannot be rewritten')
    }
    const mandate = this.authority.commitConsequentialAction(
      actor,
      {
        institutionId: actor.institutionId,
        principalId: actor.principalId,
        action,
        resourceId: decision.resourceId,
        commitAt: at,
        draftAuthorId: decision.authorId,
        separationOfDuties: true,
      },
      (bound) => bound,
    )
    if (actor.actorKind !== 'human') {
      deny('Institutional adoption requires a competent human mandate')
    }
    return cloneJson(write(decision, mandate.id))
  }

  private assertHash(decision: SageInstitutionalDecisionRecord, expected?: string): void {
    const current = hashDocument(decision.title, decision.body, decision.documentVersion)
    if (current !== decision.documentHash) {
      deny('Decision document hash no longer matches the reviewed version')
    }
    if (expected && expected !== decision.documentHash) {
      deny('Adoption requires the approved document hash and version')
    }
  }

  private assertMutableDraft(decision: SageInstitutionalDecisionRecord): void {
    if (decision.disposition !== 'draft') {
      conflict('Only a draft decision can be proposed')
    }
  }

  private append(
    decision: SageInstitutionalDecisionRecord,
    actor: SageInstitutionalActor,
    event: SageDecisionEvent['event'],
    at: string,
    note: string,
    mandateId: string | null,
  ): void {
    decision.eventLog = [
      ...decision.eventLog,
      {
        at,
        actorId: actor.principalId,
        actorKind: actor.actorKind,
        event,
        note,
        mandateId,
      },
    ]
  }

  private requireDecision(institutionId: string, decisionId: string): SageInstitutionalDecisionRecord {
    const decision = this.decisions.get(decisionId)
    if (!decision) notFound('Decision')
    if (decision.institutionId !== institutionId) notFound('Decision')
    return decision
  }
}

export function decisionHasRequiredFields(decision: SageInstitutionalDecisionRecord): boolean {
  const required: (keyof SageInstitutionalDecisionRecord)[] = [
    'decisionId',
    'institutionId',
    'resourceId',
    'documentVersion',
    'documentHash',
    'disposition',
    'authoritative',
    'eventLog',
    'references',
  ]
  return required.every((key) => key in decision)
}

export function isAuthoritativeDecision(decision: SageInstitutionalDecisionRecord): boolean {
  return (
    decision.authoritative === true &&
    (decision.disposition === 'adopted' || decision.disposition === 'declined') &&
    decision.mandateId !== null &&
    decision.humanReviewerId !== null
  )
}

export function dispositionsAreDistinct(
  left: SageDecisionDisposition,
  right: SageDecisionDisposition,
): boolean {
  return left !== right
}
