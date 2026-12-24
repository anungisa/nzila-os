import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SAGE_FICTIONAL_LABEL } from './institutional-common'
import { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import { SageInstitutionalAuthorityService } from './institutional-authority'
import {
  SageSourceAttestationService,
  digestForContent,
  sourceHasRequiredFields,
} from './source-attestation'

const INST = 'SYN-INST-K2'
const RES = 'SYN-RES-K2'

function setup() {
  const holds = new SageInstitutionalLegalHoldRegistry()
  const authority = new SageInstitutionalAuthorityService(holds)
  const director = {
    principalId: 'SYN-ACT-K2-DIR',
    institutionId: INST,
    actorKind: 'human' as const,
    institutionPositionId: 'SYN-POS-K2',
    applicationRoles: ['decision_record_approver'],
    authenticated: true,
    fictional: true as const,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
  const contributor = {
    ...director,
    principalId: 'SYN-ACT-K2-CON',
    applicationRoles: ['evidence_contributor'],
  }
  authority.registerActor(director)
  authority.registerActor(contributor)
  authority.attestSeedMandate({
    id: 'SYN-MAN-K2',
    institutionId: INST,
    mandateInstrumentRef: 'SYN-INS-K2',
    instrumentVersion: '1',
    institutionPositionId: 'SYN-POS-K2',
    principalId: director.principalId,
    permittedActionSet: ['attest_source', 'transfer_custody', 'grant_authority'],
    resourceScope: [RES],
    effectiveAt: '2026-01-01T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    issuer: 'Fictional K2 Council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-01T00:00:00Z',
    adoptionBasis: 'Fictional K2 instrument',
    mandateKind: 'ordinary',
  })
  const sources = new SageSourceAttestationService(authority, holds)
  return { holds, authority, sources, director, contributor }
}

const baseSource = {
  institutionId: INST,
  sourceLocator: 'synthetic:k2/register/1',
  systemOfRecord: 'synthetic:k2-records',
  sourceOwner: INST,
  authorityClass: 'interpretation' as const,
  sourceVersion: '1',
  occurredAt: '2026-02-01T00:00:00Z',
  capturedAt: '2026-02-02T00:00:00Z',
  accessBasis: 'fictional-register',
  sensitivity: 'internal',
  fictional: true as const,
  fictionalLabel: SAGE_FICTIONAL_LABEL,
}

describe('K2 SourceAttestation', () => {
  it('exposes every contract field', () => {
    const { sources, contributor } = setup()
    const registered = sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-1',
    })
    expect(sourceHasRequiredFields(registered)).toBe(true)
    expect(registered.independentlyAttested).toBe(false)
  })

  it('E01 keeps a caller-labelled authoritative note unverified', () => {
    const { sources, contributor } = setup()
    const registered = sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-LABEL',
      userProvidedLabel: 'authoritative',
      authorityClass: 'interpretation',
    })
    expect(registered.attestationStatus).toBe('unverified')
    expect(registered.independentlyAttested).toBe(false)
    expect(registered.authorityClass).not.toBe('institution_attested_record')
  })

  it('does not treat locator or timestamp in input as proof', () => {
    const { sources, contributor } = setup()
    const registered = sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-LOC',
      sourceLocator: 'synthetic:k2/claimed-proof',
    })
    expect(registered.independentlyAttested).toBe(false)
    expect(registered.attestationStatus).toBe('unverified')
  })

  it('pins hash when a copy is made and refuses reference-mode content copies', () => {
    const { sources, contributor } = setup()
    const content = 'Fictional copied register extract'
    const copied = sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-COPY',
      copyMade: true,
      content,
    })
    expect(copied.contentDigest).toBe(digestForContent(content))
    expect(() =>
      sources.register(contributor, {
        ...baseSource,
        sourceId: 'SYN-SRC-K2-REFCOPY',
        copyMade: false,
        content: 'should not copy',
      }),
    ).toThrow(/must not copy/)
  })

  it('E02 quarantines owner/version/date mismatch without silent correction', () => {
    const { sources, director, contributor } = setup()
    sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-MIS',
      authorityClass: 'authoritative_source_reference',
    })
    const result = sources.attest(director, {
      sourceId: 'SYN-SRC-K2-MIS',
      institutionId: INST,
      resourceId: RES,
      authorityInstrumentRef: 'SYN-INS-K2',
      attestedAt: '2026-03-01T00:00:00Z',
      expectedOwner: 'SYN-INST-WRONG',
      expectedVersion: '1',
      expectedOccurredAt: '2026-02-01T00:00:00Z',
    })
    expect(result.attestationStatus).toBe('uncertain')
    expect(result.availabilityStatus).toBe('quarantined')
    expect(result.sourceOwner).toBe(INST)
    expect(result.sourceVersion).toBe('1')
  })

  it('attests only after mandate, owner, version, and occurrence date match', () => {
    const { sources, director, contributor } = setup()
    sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-OK',
      authorityClass: 'authoritative_source_reference',
    })
    const attested = sources.attest(director, {
      sourceId: 'SYN-SRC-K2-OK',
      institutionId: INST,
      resourceId: RES,
      authorityInstrumentRef: 'SYN-INS-K2',
      attestedAt: '2026-03-01T00:00:00Z',
      expectedOwner: INST,
      expectedVersion: '1',
      expectedOccurredAt: '2026-02-01T00:00:00Z',
    })
    expect(attested.independentlyAttested).toBe(true)
    expect(attested.attestationStatus).toBe('attested')
  })

  it('contributor without mandate cannot attest', () => {
    const { sources, contributor } = setup()
    sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-NOMAN',
    })
    expect(() =>
      sources.attest(contributor, {
        sourceId: 'SYN-SRC-K2-NOMAN',
        institutionId: INST,
        resourceId: RES,
        authorityInstrumentRef: 'SYN-INS-K2',
        attestedAt: '2026-03-01T00:00:00Z',
        expectedOwner: INST,
        expectedVersion: '1',
        expectedOccurredAt: '2026-02-01T00:00:00Z',
      }),
    ).toThrow(SageServiceError)
  })

  it('missing source stays missing and is not invented', () => {
    const { sources, contributor } = setup()
    const missing = sources.recordMissing({
      sourceId: 'SYN-SRC-K2-MISS',
      institutionId: INST,
      capturedAt: '2026-03-01T00:00:00Z',
      actorId: contributor.principalId,
    })
    expect(missing.availabilityStatus).toBe('missing')
    expect(missing.statement).toBeNull()
    expect(missing.sourceLocator).toBe('')
    const lookup = sources.lookup(INST, 'SYN-SRC-K2-MISS')
    expect(lookup).toEqual({ status: 'missing', sourceId: 'SYN-SRC-K2-MISS', invented: false })
    expect(sources.lookup(INST, 'SYN-SRC-K2-NEVER')).toEqual({
      status: 'missing',
      sourceId: 'SYN-SRC-K2-NEVER',
      invented: false,
    })
  })

  it('E03 conflicting sources remain conflicting', () => {
    const { sources, contributor } = setup()
    sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-C1',
      claimKey: 'acceptance',
      statement: 'Deliverable accepted',
    })
    sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-C2',
      claimKey: 'acceptance',
      statement: 'Deliverable not accepted',
    })
    const conflicts = sources.listConflicts(INST)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]?.collapsed).toBe(false)
    expect(conflicts[0]?.sourceIds).toEqual(['SYN-SRC-K2-C1', 'SYN-SRC-K2-C2'])
  })

  it('quarantines restricted material without inferring permission', () => {
    const { sources, contributor } = setup()
    const registered = sources.register(contributor, {
      ...baseSource,
      sourceId: 'SYN-SRC-K2-PRIV',
      sensitivity: 'legal_privilege',
    })
    expect(registered.availabilityStatus).toBe('quarantined')
    expect(registered.attestationStatus).toBe('quarantined')
  })

  it('transfers custody under a successor instrument and refuses a missing mandate', () => {
    const { sources, contributor, director } = setup()
    sources.register(contributor, { ...baseSource, sourceId: 'SYN-SRC-K2-CUST' })
    expect(() =>
      sources.transferCustody({
        actor: contributor,
        sourceId: 'SYN-SRC-K2-CUST',
        institutionId: INST,
        resourceId: RES,
        successorInstrumentRef: 'SYN-INS-K2-SUCC',
        newOwner: 'SYN-OWN-K2-SUCC',
        at: '2026-07-02T00:00:00Z',
      }),
    ).toThrow(SageServiceError)
    const transferred = sources.transferCustody({
      actor: director,
      sourceId: 'SYN-SRC-K2-CUST',
      institutionId: INST,
      resourceId: RES,
      successorInstrumentRef: 'SYN-INS-K2-SUCC',
      newOwner: 'SYN-OWN-K2-SUCC',
      at: '2026-07-02T00:00:00Z',
    })
    expect(transferred.sourceOwner).toBe('SYN-OWN-K2-SUCC')
    expect(transferred.custodyTrail.at(-1)?.action).toBe('transferred')
  })

  it('legal hold blocks source destruction and silent rewrite', () => {
    const { sources, holds, contributor } = setup()
    sources.register(contributor, { ...baseSource, sourceId: 'SYN-SRC-K2-HOLD' })
    holds.place({
      id: 'SYN-HOLD-K2',
      institutionId: INST,
      recordKind: 'source',
      recordId: 'SYN-SRC-K2-HOLD',
      reason: 'Fictional hold',
      placedBy: contributor.principalId,
      placedAt: '2026-03-01T00:00:00Z',
    })
    expect(() => sources.destroy(INST, 'SYN-SRC-K2-HOLD')).toThrow(/legal hold/)
    expect(() => sources.rewriteStatement(INST, 'SYN-SRC-K2-HOLD', 'rewritten')).toThrow(/legal hold/)
  })
})
