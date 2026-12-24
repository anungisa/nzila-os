import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SAGE_FICTIONAL_LABEL } from './institutional-common'
import { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import { SageInstitutionalAuthorityService } from './institutional-authority'
import { SageSourceAttestationService } from './source-attestation'
import {
  SageInterpretiveChainService,
  claimHasRequiredFields,
  isAuthoritativeFinding,
} from './interpretive-chain'

const INST = 'SYN-INST-K3'
const RES = 'SYN-RES-K3'
const Q = 'SYN-Q-K3'

function actor(
  id: string,
  kind: 'human' | 'facilitator' | 'ai' | 'system' = 'human',
  roles: readonly string[] = [],
) {
  return {
    principalId: id,
    institutionId: INST,
    actorKind: kind,
    institutionPositionId: 'SYN-POS-K3',
    applicationRoles: roles,
    authenticated: true,
    fictional: true as const,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

function setup() {
  const holds = new SageInstitutionalLegalHoldRegistry()
  const authority = new SageInstitutionalAuthorityService(holds)
  const director = actor('SYN-ACT-K3-DIR', 'human', ['decision_record_approver'])
  const reviewer = actor('SYN-ACT-K3-REV', 'human', ['internal_reviewer'])
  const facilitator = actor('SYN-ACT-K3-FAC', 'facilitator')
  const ai = actor('SYN-ACT-K3-AI', 'ai')
  for (const a of [director, reviewer, facilitator, ai]) authority.registerActor(a)
  authority.attestSeedMandate({
    id: 'SYN-MAN-K3',
    institutionId: INST,
    mandateInstrumentRef: 'SYN-INS-K3',
    instrumentVersion: '1',
    institutionPositionId: 'SYN-POS-K3',
    principalId: director.principalId,
    permittedActionSet: ['adopt_interpretation', 'attest_source', 'grant_authority'],
    resourceScope: [RES],
    effectiveAt: '2026-01-01T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    issuer: 'Fictional K3 Council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-01T00:00:00Z',
    adoptionBasis: 'Fictional K3 instrument',
    mandateKind: 'ordinary',
  })
  const sources = new SageSourceAttestationService(authority, holds)
  sources.register(reviewer, {
    sourceId: 'SYN-SRC-K3-1',
    institutionId: INST,
    sourceLocator: 'synthetic:k3/source-1',
    systemOfRecord: 'synthetic:k3-records',
    sourceOwner: INST,
    authorityClass: 'interpretation',
    sourceVersion: '1',
    occurredAt: '2026-02-01T00:00:00Z',
    capturedAt: '2026-02-02T00:00:00Z',
    accessBasis: 'fictional-register',
    sensitivity: 'internal',
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  })
  const chain = new SageInterpretiveChainService(authority, sources, holds)
  return { holds, authority, sources, chain, director, reviewer, facilitator, ai }
}

describe('K3 InterpretiveChain', () => {
  it('exposes every contract field on a draft claim', () => {
    const { chain, reviewer } = setup()
    const draft = chain.draft(reviewer, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-1',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-1'],
      assertionKind: 'interpretation',
      confidence: 'moderate',
      statement: 'Fictional draft interpretation',
      draftedAt: '2026-03-01T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    expect(claimHasRequiredFields(draft)).toBe(true)
    expect(draft.disposition).toBe('draft')
    expect(isAuthoritativeFinding(draft)).toBe(false)
  })

  it('facilitator and AI notes remain non-authoritative', () => {
    const { chain, facilitator, ai } = setup()
    const fac = chain.draft(facilitator, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-FAC',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-1'],
      assertionKind: 'interpretation',
      confidence: 'low',
      statement: 'Fictional facilitator note',
      draftedAt: '2026-03-01T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    const aiNote = chain.draft(ai, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-AI',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-1'],
      assertionKind: 'interpretation',
      confidence: 'low',
      statement: 'Fictional AI note',
      draftedAt: '2026-03-01T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    expect(fac.assertionKind).toBe('facilitator_note')
    expect(aiNote.assertionKind).toBe('ai_note')
    expect(isAuthoritativeFinding(fac)).toBe(false)
    expect(isAuthoritativeFinding(aiNote)).toBe(false)
  })

  it('requires mandated human adoption; facilitator cannot adopt', () => {
    const { chain, facilitator, director } = setup()
    chain.draft(facilitator, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-DRAFT',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-1'],
      assertionKind: 'facilitator_note',
      confidence: 'moderate',
      statement: 'Fictional facilitator draft',
      draftedAt: '2026-03-01T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    expect(() =>
      chain.adopt({
        actor: facilitator,
        claimId: 'SYN-CLM-K3-DRAFT',
        adoptedClaimId: 'SYN-CLM-K3-ADOPT-FAC',
        resourceId: RES,
        decisionRecordId: 'SYN-DEC-K3',
        at: '2026-03-02T00:00:00Z',
      }),
    ).toThrow(SageServiceError)
    const adopted = chain.adopt({
      actor: director,
      claimId: 'SYN-CLM-K3-DRAFT',
      adoptedClaimId: 'SYN-CLM-K3-ADOPT',
      resourceId: RES,
      decisionRecordId: 'SYN-DEC-K3',
      at: '2026-03-02T00:00:00Z',
    })
    expect(isAuthoritativeFinding(adopted)).toBe(true)
    expect(chain.get(INST, 'SYN-CLM-K3-DRAFT').disposition).toBe('draft')
  })

  it('E03/E06 keep contradictory claims, challenge, rebuttal, and unresolved status', () => {
    const { chain, reviewer } = setup()
    chain.draft(reviewer, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-A',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-1'],
      assertionKind: 'interpretation',
      confidence: 'moderate',
      statement: 'Staffing interruption explains delay',
      draftedAt: '2026-03-01T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    chain.draft(reviewer, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-B',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-1'],
      assertionKind: 'interpretation',
      confidence: 'low_moderate',
      statement: 'Incomplete knowledge transfer explains delay',
      draftedAt: '2026-03-01T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    chain.challenge({
      actor: reviewer,
      claimId: 'SYN-CLM-K3-A',
      counterClaimId: 'SYN-CLM-K3-B',
      commentary: 'Fictional reviewer challenge',
      at: '2026-03-03T00:00:00Z',
    })
    chain.markUnresolved({
      actor: reviewer,
      claimId: 'SYN-CLM-K3-A',
      uncertainty: 'Both explanations remain plausible',
      at: '2026-03-04T00:00:00Z',
    })
    const open = chain.listOpenConflicts(INST, Q)
    expect(open.map((c) => c.claimId).sort()).toEqual(['SYN-CLM-K3-A', 'SYN-CLM-K3-B'])
    expect(chain.get(INST, 'SYN-CLM-K3-A').disposition).toBe('unresolved')
    expect(chain.get(INST, 'SYN-CLM-K3-B').counterClaims).toContain('SYN-CLM-K3-A')
  })

  it('reconstructs lineage including missing sources without inventing narrative', () => {
    const { chain, reviewer, sources } = setup()
    sources.recordMissing({
      sourceId: 'SYN-SRC-K3-MISS',
      institutionId: INST,
      capturedAt: '2026-03-01T00:00:00Z',
      actorId: reviewer.principalId,
    })
    const draft = chain.draft(reviewer, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-MISS',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-1', 'SYN-SRC-K3-MISS'],
      assertionKind: 'interpretation',
      confidence: 'insufficient',
      statement: 'Fictional incomplete handover reading',
      draftedAt: '2026-03-02T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    expect(draft.disposition).toBe('unresolved')
    expect(draft.missingSourceIds).toContain('SYN-SRC-K3-MISS')
    const lineage = chain.reconstructLineage(INST, 'SYN-CLM-K3-MISS')
    expect(lineage.sources).toEqual([
      { sourceId: 'SYN-SRC-K3-1', status: 'found' },
      { sourceId: 'SYN-SRC-K3-MISS', status: 'missing' },
    ])
    expect(lineage.authoritative).toBe(false)
    expect(lineage.lineage[0]?.event).toBe('drafted')
  })

  it('cannot adopt a finding whose sources are missing', () => {
    const { chain, reviewer, director, sources } = setup()
    sources.recordMissing({
      sourceId: 'SYN-SRC-K3-GONE',
      institutionId: INST,
      capturedAt: '2026-03-01T00:00:00Z',
      actorId: reviewer.principalId,
    })
    chain.draft(reviewer, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-GONE',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-GONE'],
      assertionKind: 'interpretation',
      confidence: 'insufficient',
      statement: 'Fictional missing-source claim',
      draftedAt: '2026-03-02T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    expect(() =>
      chain.adopt({
        actor: director,
        claimId: 'SYN-CLM-K3-GONE',
        adoptedClaimId: 'SYN-CLM-K3-GONE-ADOPT',
        resourceId: RES,
        decisionRecordId: 'SYN-DEC-K3-GONE',
        at: '2026-03-03T00:00:00Z',
      }),
    ).toThrow(/missing/)
  })

  it('rejects CLEAR score fields on drafts', () => {
    const { chain, reviewer } = setup()
    expect(() =>
      chain.draft(reviewer, {
        questionId: Q,
        claimId: 'SYN-CLM-K3-SCORE',
        institutionId: INST,
        sourceIds: ['SYN-SRC-K3-1'],
        assertionKind: 'interpretation',
        confidence: 'moderate',
        statement: 'Fictional scored draft',
        draftedAt: '2026-03-01T00:00:00Z',
        fictional: true,
        fictionalLabel: SAGE_FICTIONAL_LABEL,
        ...({ ranking: 1 } as object),
      }),
    ).toThrow(/CLEAR score/)
  })

  it('legal hold blocks interpretive destruction and silent rewrite', () => {
    const { chain, holds, reviewer } = setup()
    chain.draft(reviewer, {
      questionId: Q,
      claimId: 'SYN-CLM-K3-HOLD',
      institutionId: INST,
      sourceIds: ['SYN-SRC-K3-1'],
      assertionKind: 'interpretation',
      confidence: 'moderate',
      statement: 'Fictional held interpretation',
      draftedAt: '2026-03-01T00:00:00Z',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    })
    holds.place({
      id: 'SYN-HOLD-K3',
      institutionId: INST,
      recordKind: 'interpretive_claim',
      recordId: 'SYN-CLM-K3-HOLD',
      reason: 'Fictional hold',
      placedBy: reviewer.principalId,
      placedAt: '2026-03-02T00:00:00Z',
    })
    expect(() => chain.destroy(INST, 'SYN-CLM-K3-HOLD')).toThrow(/legal hold/)
    expect(() => chain.rewriteStatement(INST, 'SYN-CLM-K3-HOLD', 'rewritten')).toThrow(/legal hold/)
  })
})
