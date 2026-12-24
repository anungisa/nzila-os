// ─── @nzila/sage-core — fictional K6 institution profile fixtures ───────────
// Two families on one unchanged core: civic services office and regulator.
// All records labelled FICTIONAL.

import { SAGE_FICTIONAL_LABEL } from './institutional-common'
import type { SageInstitutionConfigurationInput } from './institution-configuration'

const F = { fictional: true as const, fictionalLabel: SAGE_FICTIONAL_LABEL }

export const FICTIONAL_K6_CIVIC_SERVICES_PROFILE: SageInstitutionConfigurationInput = {
  configurationId: 'SYN-CFG-P01',
  institutionId: 'SYN-INST-P01',
  institutionType: 'other_public_institution',
  profileFamily: 'civic_services_office',
  organizationBoundary: 'Fictional Alder Civic Services Office',
  effectiveAt: '2026-01-15T00:00:00Z',
  riskProfile: {
    defaultClearTier: 3,
    privacySensitivity: 'internal_client_service',
  },
  officialLanguageRequirements: 'en-CA_and_fr-CA',
  functionMappings: [
    {
      functionId: 'service_director',
      positionId: 'SYN-POS-P01-DIR',
      permittedActions: ['approve', 'adopt', 'ratify'],
    },
    {
      functionId: 'internal_reviewer',
      positionId: 'SYN-POS-P01-REV',
      permittedActions: ['review'],
    },
  ],
  retentionRules: {
    retainAdoptedRecordsDays: 2555,
    retainWorkingNotesDays: 365,
  },
  sourceAdapters: [{ adapterKind: 'manual_source_register', copyByDefault: false }],
  approvalActorId: 'SYN-ACT-P01-DIR',
  ...F,
}

export const FICTIONAL_K6_REGULATOR_PROFILE: SageInstitutionConfigurationInput = {
  configurationId: 'SYN-CFG-R01',
  institutionId: 'SYN-INST-R01-A',
  institutionType: 'regulator',
  profileFamily: 'regulator',
  organizationBoundary: 'Fictional Harbour Professional Council A',
  effectiveAt: '2026-02-01T00:00:00Z',
  riskProfile: {
    defaultClearTier: 4,
    privacySensitivity: 'regulatory_high_trust',
  },
  officialLanguageRequirements: 'en-CA_and_fr-CA',
  functionMappings: [
    {
      functionId: 'registrar',
      positionId: 'SYN-POS-R01-REG-A',
      permittedActions: ['approve', 'adopt', 'ratify', 'transfer_custody'],
    },
  ],
  retentionRules: {
    retainAdoptedRecordsDays: 3650,
    retainWorkingNotesDays: 730,
  },
  sourceAdapters: [{ adapterKind: 'manual_source_register', copyByDefault: false }],
  approvalActorId: 'SYN-ACT-R01-A',
  ...F,
}

export const FICTIONAL_K6_PROFILES = [
  FICTIONAL_K6_CIVIC_SERVICES_PROFILE,
  FICTIONAL_K6_REGULATOR_PROFILE,
] as const
