import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SAGE_FICTIONAL_LABEL } from './institutional-common'
import { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import { SageInstitutionalAuthorityService } from './institutional-authority'
import {
  SageDecisionAndAdoptionService,
  decisionHasRequiredFields,
  isAuthoritativeDecision,
} from './decision-adoption'

const INST = 'SYN-INST-K4'
const RES = 'SYN-RES-K4'

function actor(
  id: string,
  kind: 'human' | 'facilitator' | 'ai' | 'system' = 'human',
  roles: readonly string[] = [],
) {
  return {
    principalId: id,
    institutionId: INST,
    actorKind: kind,
    institutionPositionId: 'SYN-POS-K4',
    applicationRoles: roles,
    authenticated: true,
    fictional: true as const,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

function setup() {
  const holds = new SageInstitutionalLegalHoldRegistry()
  const authority = new SageInstitutionalAuthorityService(holds)
  const director = actor('SYN-ACT-K4-DIR', 'human', ['decision_record_approver'])
  const reviewer = actor('SYN-ACT-K4-REV', 'human', ['internal_reviewer'])
  const facilitator = actor('SYN-ACT-K4-FAC', 'facilitator')
  const ai = actor('SYN-ACT-K4-AI', 'ai')
  const admin = actor('SYN-ACT-K4-ADM', 'human', ['tenant_admin', 'organization_admin'])
  for (const a of [director, reviewer, facilitator, ai, admin]) authority.registerActor(a)
  authority.attestSeedMandate({
    id: 'SYN-MAN-K4',
    institutionId: INST,
    mandateInstrumentRef: 'SYN-INS-K4',
    instrumentVersion: '1',
    institutionPositionId: 'SYN-POS-K4',
    principalId: director.principalId,
    permittedActionSet: ['adopt', 'ratify', 'grant_authority'],
    resourceScope: [RES],
    effectiveAt: '2026-01-01T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    issuer: 'Fictional K4 Council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-01T00:00:00Z',
    adoptionBasis: 'Fictional attested instrument',
    mandateKind: 'ordinary',
  })
  const decisions = new SageDecisionAndAdoptionService(authority, holds)
  return { holds, authority, decisions, director, reviewer, facilitator, ai, admin }
}

function draft(
  decisions: SageDecisionAndAdoptionService,
  author: ReturnType<typeof actor>,
  id: string,
) {
  return decisions.draft(author, {
    decisionId: id,
    institutionId: INST,
    resourceId: RES,
    title: 'Fictional renewal proposal',
    body: 'Fictional draft body',
    documentVersion: '1',
    references: ['SYN-REF-K4'],
    draftedAt: '2026-06-01T00:00:00Z',
    fictional: true,
    fictionalLabel: 'FICTIONAL',
  })
}

describe('K4 DecisionAndAdoption', () => {
  it('exposes required decision fields and keeps drafts non-authoritative', () => {
    const { decisions, facilitator } = setup()
    const record = draft(decisions, facilitator, 'SYN-DEC-K4-DRAFT')
    expect(decisionHasRequiredFields(record)).toBe(true)
    expect(record.draftKind).toBe('facilitator_note')
    expect(record.authoritative).toBe(false)
    expect(isAuthoritativeDecision(record)).toBe(false)
    expect(record.documentHash).toHaveLength(64)
    expect(record.fictionalLabel).toBe('FICTIONAL')
  })

  it('keeps AI synthesis non-authoritative and refuses AI adoption', () => {
    const { decisions, ai } = setup()
    const record = draft(decisions, ai, 'SYN-DEC-K4-AI')
    expect(record.draftKind).toBe('ai_synthesis')
    expect(isAuthoritativeDecision(record)).toBe(false)
    expect(() =>
      decisions.adopt(ai, {
        decisionId: record.decisionId,
        adoptedDecisionId: 'SYN-DEC-K4-AI-ADOPT',
        at: '2026-06-02T00:00:00Z',
      }),
    ).toThrow(/System, AI|human mandate|mandate/)
  })

  it('requires a competent human K1 mandate and refuses tenant admin adoption', () => {
    const { decisions, facilitator, admin } = setup()
    const record = draft(decisions, facilitator, 'SYN-DEC-K4-ADM')
    expect(() =>
      decisions.adopt(admin, {
        decisionId: record.decisionId,
        adoptedDecisionId: 'SYN-DEC-K4-ADM-ADOPT',
        at: '2026-06-02T00:00:00Z',
      }),
    ).toThrow(SageServiceError)
  })

  it('A07 refuses draft-author self-adoption', () => {
    const { decisions, director } = setup()
    const record = draft(decisions, director, 'SYN-DEC-K4-SELF')
    expect(() =>
      decisions.adopt(director, {
        decisionId: record.decisionId,
        adoptedDecisionId: 'SYN-DEC-K4-SELF-ADOPT',
        at: '2026-06-02T00:00:00Z',
      }),
    ).toThrow(/Draft author cannot adopt/)
  })

  it('adopts under a separate human mandate and pins document hash/version', () => {
    const { decisions, facilitator, director, reviewer } = setup()
    const record = draft(decisions, facilitator, 'SYN-DEC-K4-OK')
    decisions.propose(facilitator, record.decisionId, '2026-06-01T12:00:00Z')
    decisions.review(reviewer, {
      decisionId: record.decisionId,
      at: '2026-06-01T13:00:00Z',
      commentary: 'Fictional review complete',
    })
    const adopted = decisions.adopt(director, {
      decisionId: record.decisionId,
      adoptedDecisionId: 'SYN-DEC-K4-OK-ADOPT',
      at: '2026-06-02T00:00:00Z',
      expectedDocumentHash: record.documentHash,
    })
    expect(adopted.disposition).toBe('adopted')
    expect(isAuthoritativeDecision(adopted)).toBe(true)
    expect(adopted.mandateId).toBe('SYN-MAN-K4')
    expect(decisions.get(INST, record.decisionId).authoritative).toBe(false)
  })

  it('keeps adopted, declined, disputed, and superseded distinct', () => {
    const { decisions, facilitator, director } = setup()
    const a = draft(decisions, facilitator, 'SYN-DEC-K4-A')
    const adopted = decisions.adopt(director, {
      decisionId: a.decisionId,
      adoptedDecisionId: 'SYN-DEC-K4-A-ADOPT',
      at: '2026-06-02T00:00:00Z',
    })
    const b = draft(decisions, facilitator, 'SYN-DEC-K4-B')
    const declined = decisions.decline(director, {
      decisionId: b.decisionId,
      declinedDecisionId: 'SYN-DEC-K4-B-DECL',
      at: '2026-06-03T00:00:00Z',
      reason: 'Fictional sponsor rejects renewal',
      futureReviewContext: 'Revisit after missing deliverable is received',
    })
    const c = draft(decisions, facilitator, 'SYN-DEC-K4-C')
    const disputed = decisions.dispute(director, {
      decisionId: c.decisionId,
      at: '2026-06-03T00:00:00Z',
      commentary: 'Fictional contest retained',
    })
    const successorDraft = draft(decisions, facilitator, 'SYN-DEC-K4-D')
    const successor = decisions.adopt(director, {
      decisionId: successorDraft.decisionId,
      adoptedDecisionId: 'SYN-DEC-K4-D-ADOPT',
      at: '2026-06-04T00:00:00Z',
    })
    const superseded = decisions.supersede(director, {
      decisionId: adopted.decisionId,
      successorDecisionId: successor.decisionId,
      at: '2026-06-05T00:00:00Z',
    })
    expect(new Set([adopted.disposition, declined.disposition, disputed.disposition, superseded.disposition]).size).toBe(
      4,
    )
    expect(declined.disposition).toBe('declined')
    expect(disputed.disposition).toBe('disputed')
    expect(superseded.disposition).toBe('superseded')
  })

  it('T05 preserves rejection, reasons, and future review context', () => {
    const { decisions, facilitator, director } = setup()
    const draftRecord = draft(decisions, facilitator, 'SYN-DEC-K4-T05')
    const declined = decisions.decline(director, {
      decisionId: draftRecord.decisionId,
      declinedDecisionId: 'SYN-DEC-K4-T05-DECL',
      at: '2026-06-03T00:00:00Z',
      reason: 'Fictional sponsor rejects renewal',
      futureReviewContext: 'Return when actual spend and final deliverable are on file',
    })
    expect(declined.declineReason).toMatch(/rejects renewal/)
    expect(declined.futureReviewContext).toMatch(/actual spend/)
    expect(() => decisions.replaceDeclined(director, declined.decisionId)).toThrow(/cannot be silently replaced/)
    expect(decisions.get(INST, declined.decisionId).disposition).toBe('declined')
    const lineage = decisions.reconstructLineage(INST, declined.decisionId)
    expect(lineage.eventLog.some((event) => event.event === 'declined')).toBe(true)
  })

  it('refuses a CLEAR score on a decision draft', () => {
    const { decisions, facilitator } = setup()
    expect(() =>
      decisions.draft(facilitator, {
        decisionId: 'SYN-DEC-K4-SCORE',
        institutionId: INST,
        resourceId: RES,
        title: 'Fictional scored draft',
        body: 'Fictional body',
        documentVersion: '1',
        draftedAt: '2026-06-01T00:00:00Z',
        fictional: true,
        fictionalLabel: 'FICTIONAL',
        ...({ ranking: 1 } as object),
      } as never),
    ).toThrow(/CLEAR score/)
  })
})
