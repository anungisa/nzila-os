import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SAGE_FICTIONAL_LABEL } from './institutional-common'
import { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import {
  SageInstitutionalAuthorityService,
  type SageInstitutionalActor,
  type SageMandateMintRequest,
} from './institutional-authority'
import {
  FICTIONAL_K6_CIVIC_SERVICES_PROFILE,
  FICTIONAL_K6_REGULATOR_PROFILE,
} from './institution-configuration-fixtures'
import {
  SageInstitutionConfigurationService,
  configurationHasRequiredFields,
} from './institution-configuration'

function human(
  principalId: string,
  institutionId: string,
  positionId: string,
  roles: readonly string[] = [],
  kind: SageInstitutionalActor['actorKind'] = 'human',
): SageInstitutionalActor {
  return {
    principalId,
    institutionId,
    actorKind: kind,
    institutionPositionId: positionId,
    applicationRoles: roles,
    authenticated: true,
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

function seed(
  partial: Pick<
    SageMandateMintRequest,
    'id' | 'institutionId' | 'institutionPositionId' | 'principalId' | 'resourceScope'
  >,
): SageMandateMintRequest {
  return {
    mandateInstrumentRef: `SYN-INS-${partial.id}`,
    instrumentVersion: '1',
    permittedActionSet: ['approve', 'adopt', 'ratify', 'grant_authority'],
    effectiveAt: '2026-01-01T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    issuer: 'Fictional configuration council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-01T00:00:00Z',
    adoptionBasis: 'Fictional attested configuration instrument',
    mandateKind: 'ordinary',
    ...partial,
  }
}

function setup() {
  const holds = new SageInstitutionalLegalHoldRegistry()
  const authority = new SageInstitutionalAuthorityService(holds)
  const civic = human('SYN-ACT-P01-DIR', 'SYN-INST-P01', 'SYN-POS-P01-DIR', ['decision_record_approver'])
  const civicAdmin = human('SYN-ACT-P01-ADM', 'SYN-INST-P01', 'SYN-POS-P01-ADM', [
    'organization_admin',
    'tenant_admin',
  ])
  const regulator = human('SYN-ACT-R01-A', 'SYN-INST-R01-A', 'SYN-POS-R01-REG-A', [
    'decision_record_approver',
  ])
  for (const actor of [civic, civicAdmin, regulator]) authority.registerActor(actor)
  authority.attestSeedMandate(
    seed({
      id: 'SYN-MAN-CFG-P01',
      institutionId: 'SYN-INST-P01',
      institutionPositionId: 'SYN-POS-P01-DIR',
      principalId: 'SYN-ACT-P01-DIR',
      resourceScope: ['SYN-CFG-P01', 'SYN-CFG-P01-V2'],
    }),
  )
  authority.attestSeedMandate(
    seed({
      id: 'SYN-MAN-CFG-R01',
      institutionId: 'SYN-INST-R01-A',
      institutionPositionId: 'SYN-POS-R01-REG-A',
      principalId: 'SYN-ACT-R01-A',
      resourceScope: ['SYN-CFG-R01'],
    }),
  )
  const svc = new SageInstitutionConfigurationService(authority, holds)
  return { holds, authority, svc, civic, civicAdmin, regulator }
}

describe('K6 InstitutionConfiguration', () => {
  it('exposes every contract field and labels fixtures FICTIONAL', () => {
    const preview = setup().svc.preview(FICTIONAL_K6_CIVIC_SERVICES_PROFILE)
    expect(configurationHasRequiredFields(preview)).toBe(true)
    expect(preview.fictionalLabel).toBe('FICTIONAL')
    expect(FICTIONAL_K6_CIVIC_SERVICES_PROFILE.fictionalLabel).toBe('FICTIONAL')
    expect(FICTIONAL_K6_REGULATOR_PROFILE.fictionalLabel).toBe('FICTIONAL')
  })

  it('runs two fictional profiles on one unchanged core with different risk and retention', () => {
    const { svc, civic, regulator } = setup()
    const civicConfig = svc.apply(civic, FICTIONAL_K6_CIVIC_SERVICES_PROFILE, '2026-03-01T00:00:00Z')
    const regulatorConfig = svc.apply(regulator, FICTIONAL_K6_REGULATOR_PROFILE, '2026-03-01T00:00:00Z')
    svc.assertUnchangedCore(svc)
    expect(civicConfig.institutionType).toBe('other_public_institution')
    expect(civicConfig.profileFamily).toBe('civic_services_office')
    expect(regulatorConfig.institutionType).toBe('regulator')
    expect(regulatorConfig.profileFamily).toBe('regulator')
    expect(civicConfig.riskProfile.defaultClearTier).toBe(3)
    expect(regulatorConfig.riskProfile.defaultClearTier).toBe(4)
    expect(civicConfig.retentionRules.retainAdoptedRecordsDays).not.toBe(
      regulatorConfig.retentionRules.retainAdoptedRecordsDays,
    )
    expect(civicConfig.sourceAdapters[0]?.adapterKind).toBe('manual_source_register')
    expect(regulatorConfig.sourceAdapters[0]?.copyByDefault).toBe(false)
    expect(civicConfig.invariants.clearAddsScore).toBe(false)
    expect(regulatorConfig.invariants.humanAdoptionRequired).toBe(true)
  })

  it('A13 rejects a tier-4 override that weakens canonical high-risk obligations', () => {
    const { svc } = setup()
    expect(() =>
      svc.preview({
        ...FICTIONAL_K6_REGULATOR_PROFILE,
        mandatoryEvidenceByTier: {
          4: ['institutional_question', 'accountable_owner'],
        },
      }),
    ).toThrow(SageServiceError)
  })

  it('refuses constitutional overrides, high-risk domain extensions, M365 adapter, and unauthorized copy', () => {
    const { svc } = setup()
    expect(() =>
      svc.preview({ ...FICTIONAL_K6_CIVIC_SERVICES_PROFILE, humanAdoptionRequired: false }),
    ).toThrow(/human-adoption/)
    expect(() =>
      svc.preview({ ...FICTIONAL_K6_CIVIC_SERVICES_PROFILE, clearAddsScore: true }),
    ).toThrow(/CLEAR score/)
    expect(() =>
      svc.preview({
        ...FICTIONAL_K6_CIVIC_SERVICES_PROFILE,
        highRiskDomainExtensions: ['personnel_performance_scoring'],
      }),
    ).toThrow(/High-risk domain/)
    expect(() =>
      svc.preview({
        ...FICTIONAL_K6_CIVIC_SERVICES_PROFILE,
        sourceAdapters: [{ adapterKind: 'm365_sharepoint_reference' }],
      }),
    ).toThrow(/Manual source register/)
    expect(() =>
      svc.preview({
        ...FICTIONAL_K6_CIVIC_SERVICES_PROFILE,
        sourceAdapters: [{ adapterKind: 'manual_source_register', copyByDefault: true }],
      }),
    ).toThrow(/Unauthorized source copy/)
  })

  it('requires a mandate; tenant admin cannot approve configuration', () => {
    const { svc, civicAdmin } = setup()
    expect(() =>
      svc.apply(
        civicAdmin,
        { ...FICTIONAL_K6_CIVIC_SERVICES_PROFILE, approvalActorId: civicAdmin.principalId },
        '2026-03-01T00:00:00Z',
      ),
    ).toThrow(/mandate/)
  })

  it('COM-03 versions configuration and reverts to the prior version', () => {
    const { svc, civic } = setup()
    const first = svc.apply(civic, FICTIONAL_K6_CIVIC_SERVICES_PROFILE, '2026-03-01T00:00:00Z')
    expect(first.version).toBe(1)
    expect(first.reversionVersion).toBeNull()
    const second = svc.apply(
      civic,
      {
        ...FICTIONAL_K6_CIVIC_SERVICES_PROFILE,
        configurationId: 'SYN-CFG-P01-V2',
        retentionRules: { retainAdoptedRecordsDays: 2000, retainWorkingNotesDays: 180 },
      },
      '2026-04-01T00:00:00Z',
    )
    expect(second.version).toBe(2)
    expect(second.reversionVersion).toBe(1)
    const reverted = svc.revert(civic, {
      institutionId: 'SYN-INST-P01',
      configurationId: 'SYN-CFG-P01-V2',
      at: '2026-04-02T00:00:00Z',
    })
    expect(reverted.configurationId).toBe('SYN-CFG-P01')
    expect(reverted.retentionRules.retainAdoptedRecordsDays).toBe(2555)
    expect(svc.listVersions('SYN-INST-P01').length).toBeGreaterThanOrEqual(2)
  })

  it('legal hold blocks silent rewrite and destruction of configuration', () => {
    const { svc, civic, holds } = setup()
    svc.apply(civic, FICTIONAL_K6_CIVIC_SERVICES_PROFILE, '2026-03-01T00:00:00Z')
    holds.place({
      id: 'SYN-HLD-CFG-P01',
      institutionId: 'SYN-INST-P01',
      recordKind: 'institution_configuration',
      recordId: 'SYN-CFG-P01',
      reason: 'Fictional hold',
      placedBy: 'SYN-ACT-P01-DIR',
      placedAt: '2026-03-02T00:00:00Z',
    })
    expect(() =>
      svc.apply(
        civic,
        { ...FICTIONAL_K6_CIVIC_SERVICES_PROFILE, configurationId: 'SYN-CFG-P01' },
        '2026-03-03T00:00:00Z',
      ),
    ).toThrow(/legal hold/)
    expect(() => svc.destroy('SYN-INST-P01', 'SYN-CFG-P01')).toThrow(/legal hold/)
  })
})
