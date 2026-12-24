import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import {
  SageInstitutionalAuthorityService,
  mandateHasRequiredFields,
  type SageInstitutionalActor,
  type SageMandateMintRequest,
} from './institutional-authority'
import { SAGE_FICTIONAL_LABEL } from './institutional-common'

const INST = 'SYN-INST-K1'
const RES = 'SYN-RES-K1'

function human(
  id: string,
  roles: readonly string[] = [],
  kind: SageInstitutionalActor['actorKind'] = 'human',
): SageInstitutionalActor {
  return {
    principalId: id,
    institutionId: INST,
    actorKind: kind,
    institutionPositionId: 'SYN-POS-K1',
    applicationRoles: roles,
    authenticated: true,
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

function seedMandate(
  overrides: Partial<SageMandateMintRequest> = {},
): SageMandateMintRequest {
  return {
    id: 'SYN-MAN-K1',
    institutionId: INST,
    mandateInstrumentRef: 'SYN-INS-K1',
    instrumentVersion: '1',
    institutionPositionId: 'SYN-POS-K1',
    principalId: 'SYN-ACT-DIR',
    permittedActionSet: ['ratify', 'adopt', 'delegate', 'grant_authority', 'adopt_interpretation'],
    resourceScope: [RES],
    effectiveAt: '2026-01-01T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    issuer: 'Fictional K1 Council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-01T00:00:00Z',
    adoptionBasis: 'Fictional attested instrument',
    mandateKind: 'ordinary',
    ...overrides,
  }
}

function setup() {
  const holds = new SageInstitutionalLegalHoldRegistry()
  const svc = new SageInstitutionalAuthorityService(holds)
  const director = human('SYN-ACT-DIR', ['decision_record_approver'])
  const admin = human('SYN-ACT-ADM', ['organization_admin', 'tenant_admin', 'platform_admin'])
  const acting = human('SYN-ACT-ACTING')
  const successor = human('SYN-ACT-SUC')
  const system = human('SYN-ACT-SYS', [], 'system')
  for (const a of [director, admin, acting, successor, system]) svc.registerActor(a)
  const mandate = svc.attestSeedMandate(seedMandate())
  return { holds, svc, director, admin, acting, successor, system, mandate }
}

describe('K1 InstitutionalAuthority', () => {
  it('exposes every contract field on a minted mandate', () => {
    const { mandate } = setup()
    expect(mandateHasRequiredFields(mandate)).toBe(true)
    expect(mandate.fictionalLabel).toBe('FICTIONAL')
  })

  it('A01 permits exact action/resource/time under an active mandate and binds audit', () => {
    const { svc, director } = setup()
    const allowed = svc.assertConsequentialAction(director, {
      institutionId: INST,
      principalId: director.principalId,
      action: 'ratify',
      resourceId: RES,
      commitAt: '2026-06-01T00:00:00Z',
    })
    expect(allowed.id).toBe('SYN-MAN-K1')
    expect(svc.auditTrail().at(-1)?.outcome).toBe('allowed')
  })

  it('A02 refuses tenant admin without mandate even when authenticated', () => {
    const { svc, admin } = setup()
    expect(() =>
      svc.assertConsequentialAction(admin, {
        institutionId: INST,
        principalId: admin.principalId,
        action: 'ratify',
        resourceId: RES,
        commitAt: '2026-06-01T00:00:00Z',
      }),
    ).toThrow(SageServiceError)
  })

  it('refuses platform role and authentication as mandate substitutes', () => {
    const { svc, admin } = setup()
    expect(admin.authenticated).toBe(true)
    expect(admin.applicationRoles).toContain('platform_admin')
    expect(() =>
      svc.assertConsequentialAction(admin, {
        institutionId: INST,
        principalId: admin.principalId,
        action: 'adopt',
        resourceId: RES,
        commitAt: '2026-06-01T00:00:00Z',
      }),
    ).toThrow(/mandate/)
  })

  it('A03 refuses system/AI adopt, approve, delegate, and certify', () => {
    const { svc, system } = setup()
    for (const action of ['adopt', 'approve', 'delegate', 'certify']) {
      expect(() =>
        svc.assertConsequentialAction(system, {
          institutionId: INST,
          principalId: system.principalId,
          action,
          resourceId: RES,
          commitAt: '2026-06-01T00:00:00Z',
        }),
      ).toThrow(/System, AI/)
    }
  })

  it('A04 rechecks expiry at commit and does not half-write', () => {
    const { svc, director } = setup()
    svc.assertConsequentialAction(director, {
      institutionId: INST,
      principalId: director.principalId,
      action: 'ratify',
      resourceId: RES,
      commitAt: '2026-12-30T00:00:00Z',
      viewedAt: '2026-12-30T00:00:00Z',
    })
    expect(() =>
      svc.commitConsequentialAction(
        director,
        {
          institutionId: INST,
          principalId: director.principalId,
          action: 'ratify',
          resourceId: RES,
          viewedAt: '2026-12-30T00:00:00Z',
          commitAt: '2027-01-01T00:00:00Z',
        },
        () => 'written',
      ),
    ).toThrow(SageServiceError)
    expect(svc.committedWriteCount()).toBe(0)
  })

  it('refuses revoked mandate at commit time', () => {
    const { svc, director } = setup()
    svc.revokeMandate({
      mandateId: 'SYN-MAN-K1',
      revokedAt: '2026-06-01T00:00:00Z',
      actor: director,
    })
    expect(() =>
      svc.commitConsequentialAction(
        director,
        {
          institutionId: INST,
          principalId: director.principalId,
          action: 'ratify',
          resourceId: RES,
          commitAt: '2026-06-02T00:00:00Z',
        },
        () => 'written',
      ),
    ).toThrow(SageServiceError)
    expect(svc.committedWriteCount()).toBe(0)
  })

  it('tenant admin cannot mint authority without granting mandate and verified instrument', () => {
    const { svc, admin } = setup()
    expect(() =>
      svc.mintMandate(
        admin,
        seedMandate({
          id: 'SYN-MAN-K1-ADMIN',
          principalId: admin.principalId,
        }),
      ),
    ).toThrow(/cannot mint authority/)
  })

  it('records acting mandate that cannot exceed predecessor scope or period', () => {
    const { svc, director, acting } = setup()
    const actingMandate = svc.recordActingMandate(director, {
      ...seedMandate({
        id: 'SYN-MAN-K1-ACT',
        principalId: acting.principalId,
        permittedActionSet: ['ratify'],
        effectiveAt: '2026-03-01T00:00:00Z',
        expiresAt: '2026-04-01T00:00:00Z',
        attestedAt: '2026-03-01T00:00:00Z',
        mandateKind: 'acting',
        predecessorMandateId: 'SYN-MAN-K1',
      }),
    })
    expect(actingMandate.mandateKind).toBe('acting')
    expect(() =>
      svc.recordActingMandate(director, {
        ...seedMandate({
          id: 'SYN-MAN-K1-ACT-LONG',
          principalId: acting.principalId,
          expiresAt: '2027-06-01T00:00:00Z',
          attestedAt: '2026-03-01T00:00:00Z',
          mandateKind: 'acting',
          predecessorMandateId: 'SYN-MAN-K1',
        }),
      }),
    ).toThrow(/cannot outlive/)
  })

  it('succession grants only explicitly adopted rights and does not reuse predecessor identity', () => {
    const { svc, director, successor } = setup()
    const succeeded = svc.recordSuccession(director, {
      ...seedMandate({
        id: 'SYN-MAN-K1-SUC',
        principalId: successor.principalId,
        permittedActionSet: ['ratify'],
        attestedAt: '2026-07-01T00:00:00Z',
        effectiveAt: '2026-07-01T00:00:00Z',
        mandateKind: 'succession',
        predecessorMandateId: 'SYN-MAN-K1',
      }),
    })
    expect(succeeded.successorOfPrincipalId).toBe(director.principalId)
    expect(succeeded.permittedActionSet).toEqual(['ratify'])
    expect(() =>
      svc.assertConsequentialAction(successor, {
        institutionId: INST,
        principalId: successor.principalId,
        action: 'delegate',
        resourceId: RES,
        commitAt: '2026-08-01T00:00:00Z',
      }),
    ).toThrow(SageServiceError)
  })

  it('A05 preserves historic mandate validity without rewriting it after expiry', () => {
    const { svc } = setup()
    const historic = svc.evaluateHistoricalMandate('SYN-MAN-K1', '2026-06-01T00:00:00Z')
    expect(historic.historicallyValid).toBe(true)
    const later = svc.evaluateHistoricalMandate('SYN-MAN-K1', '2027-01-02T00:00:00Z')
    expect(later.historicallyValid).toBe(false)
    expect(svc.getMandate('SYN-MAN-K1').adoptionBasis).toBe('Fictional attested instrument')
  })

  it('A07 refuses creator/approver self-adoption when separation of duties is required', () => {
    const { svc, director } = setup()
    expect(() =>
      svc.assertConsequentialAction(director, {
        institutionId: INST,
        principalId: director.principalId,
        action: 'adopt',
        resourceId: RES,
        commitAt: '2026-06-01T00:00:00Z',
        draftAuthorId: director.principalId,
        separationOfDuties: true,
      }),
    ).toThrow(/Draft author/)
  })

  it('cross-institution action is a non-disclosing refusal', () => {
    const { svc, director } = setup()
    expect(() =>
      svc.assertConsequentialAction(director, {
        institutionId: 'SYN-INST-OTHER',
        principalId: director.principalId,
        action: 'ratify',
        resourceId: RES,
        commitAt: '2026-06-01T00:00:00Z',
      }),
    ).toThrow(/not found/i)
  })

  it('legal hold blocks destruction and silent rewrite of a mandate record', () => {
    const { svc, holds } = setup()
    holds.place({
      id: 'SYN-HOLD-K1',
      institutionId: INST,
      recordKind: 'mandate',
      recordId: 'SYN-MAN-K1',
      reason: 'Fictional litigation hold',
      placedBy: 'SYN-ACT-DIR',
      placedAt: '2026-06-01T00:00:00Z',
    })
    expect(() => svc.destroyMandate(INST, 'SYN-MAN-K1')).toThrow(/legal hold/)
    expect(() => svc.rewriteMandateInstrument(INST, 'SYN-MAN-K1', '2')).toThrow(/legal hold/)
    expect(svc.getMandate('SYN-MAN-K1').instrumentVersion).toBe('1')
  })

  it('rejects CLEAR score fields on mandate mint', () => {
    const { svc } = setup()
    expect(() =>
      svc.attestSeedMandate({
        ...seedMandate({ id: 'SYN-MAN-K1-SCORE' }),
        ...({ clearScore: 12 } as object),
      } as SageMandateMintRequest),
    ).toThrow(/CLEAR score/)
  })
})
