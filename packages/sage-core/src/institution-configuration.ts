// ─── @nzila/sage-core — K6 InstitutionConfiguration ─────────────────────────
// Versioned institution profiles on one unchanged core. Configuration cannot
// override constitutional invariants. Manual source register first.
// No unauthorized source copy. Fictional fixtures only. Fail closed.

import { canonicalJsonStringify, sha256Hex } from './export-scope'
import { conflict, invalidInput, notFound, orgBoundary } from './service-errors'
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
import {
  SAGE_CLEAR_TIER_MINIMUM_PACKAGE,
  type SageClearTier,
} from './clear-method'
import { SAGE_INSTITUTION_TYPES, type SageInstitutionType } from './types'

export const SAGE_K6_PROFILE_FAMILIES = ['civic_services_office', 'regulator'] as const
export type SageK6ProfileFamily = (typeof SAGE_K6_PROFILE_FAMILIES)[number]

export const SAGE_HIGH_RISK_DOMAIN_EXCLUSIONS = [
  'clinical_adjudication',
  'personnel_performance_scoring',
  'individual_surveillance',
  'legal_determination_engine',
  'labour_dispute_adjudication',
  'p5_intelligence_network',
] as const
export type SageHighRiskDomainExclusion = (typeof SAGE_HIGH_RISK_DOMAIN_EXCLUSIONS)[number]

export const SAGE_SOURCE_ADAPTER_KINDS = [
  'manual_source_register',
  'm365_sharepoint_reference',
] as const
export type SageSourceAdapterKind = (typeof SAGE_SOURCE_ADAPTER_KINDS)[number]

export const SAGE_OFFICIAL_LANGUAGE_MODES = ['en-CA', 'fr-CA', 'en-CA_and_fr-CA'] as const
export type SageOfficialLanguageMode = (typeof SAGE_OFFICIAL_LANGUAGE_MODES)[number]

export type SageRiskProfile = {
  defaultClearTier: SageClearTier
  privacySensitivity: string
  highRiskOverridesForbidden: true
}

export type SageApprovalRules = {
  humanAdoptionRequired: true
  draftAuthorCannotApprove: true
  facilitatorCannotRatify: true
  adminCannotSubstituteMandate: true
  tier4IndependentReviewRequired: true
}

export type SageFunctionMapping = {
  functionId: string
  positionId: string
  permittedActions: readonly string[]
}

export type SageRetentionRules = {
  retainAdoptedRecordsDays: number
  retainWorkingNotesDays: number
  legalHoldOverridesDestruction: true
}

export type SageSourceAdapterBinding = {
  adapterKind: SageSourceAdapterKind
  copyByDefault: false
  referenceBeforeCopy: true
  authorizedCopyRequiresInstrument: true
}

export type SageConstitutionalInvariants = {
  humanAdoptionRequired: true
  clearAddsScore: false
  mandateRequiredForConsequentialAction: true
  facilitatorCannotRatify: true
  fictionalDataOnly: true
  ocraOwnsRecognitionScore: true
  p5Unsold: true
  tier4MinimumPackage: readonly string[]
}

export const SAGE_CONSTITUTIONAL_INVARIANTS: SageConstitutionalInvariants = {
  humanAdoptionRequired: true,
  clearAddsScore: false,
  mandateRequiredForConsequentialAction: true,
  facilitatorCannotRatify: true,
  fictionalDataOnly: true,
  ocraOwnsRecognitionScore: true,
  p5Unsold: true,
  tier4MinimumPackage: [...SAGE_CLEAR_TIER_MINIMUM_PACKAGE[4]],
}

export type SageInstitutionConfiguration = {
  configurationId: string
  institutionId: string
  institutionType: SageInstitutionType
  profileFamily: SageK6ProfileFamily
  organizationBoundary: string
  version: number
  effectiveAt: string
  riskProfile: SageRiskProfile
  officialLanguageRequirements: SageOfficialLanguageMode
  approvalRules: SageApprovalRules
  functionMappings: readonly SageFunctionMapping[]
  mandatoryEvidenceByTier: Record<SageClearTier, readonly string[]>
  retentionRules: SageRetentionRules
  sourceAdapters: readonly SageSourceAdapterBinding[]
  approvalActorId: string
  validationReceipt: string
  reversionVersion: number | null
  status: 'preview' | 'validated' | 'active' | 'reverted'
  invariants: SageConstitutionalInvariants
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageInstitutionConfigurationInput = {
  configurationId: string
  institutionId: string
  institutionType: SageInstitutionType
  profileFamily: SageK6ProfileFamily
  organizationBoundary: string
  effectiveAt: string
  riskProfile: {
    defaultClearTier: SageClearTier
    privacySensitivity: string
  }
  officialLanguageRequirements: SageOfficialLanguageMode
  functionMappings: readonly SageFunctionMapping[]
  mandatoryEvidenceByTier?: Partial<Record<SageClearTier, readonly string[]>>
  retentionRules: {
    retainAdoptedRecordsDays: number
    retainWorkingNotesDays: number
  }
  sourceAdapters?: readonly {
    adapterKind: SageSourceAdapterKind
    copyByDefault?: boolean
  }[]
  approvalActorId: string
  highRiskDomainExtensions?: readonly string[]
  humanAdoptionRequired?: boolean
  clearAddsScore?: boolean
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageInstitutionConfigurationSnapshot = {
  versions: Array<[string, SageInstitutionConfiguration[]]>
  active: SageInstitutionConfiguration[]
}

export type SageConfigurationValidationReceipt = {
  configurationId: string
  institutionId: string
  version: number
  validatedAt: string
  digest: string
  accepted: true
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

const CANONICAL_TIER_PACKAGE: Record<SageClearTier, readonly string[]> = {
  1: [...SAGE_CLEAR_TIER_MINIMUM_PACKAGE[1]],
  2: [...SAGE_CLEAR_TIER_MINIMUM_PACKAGE[2]],
  3: [...SAGE_CLEAR_TIER_MINIMUM_PACKAGE[3]],
  4: [...SAGE_CLEAR_TIER_MINIMUM_PACKAGE[4]],
}

function requireInstitutionType(value: unknown): SageInstitutionType {
  const text = requireText(value, 'institutionType')
  if (!SAGE_INSTITUTION_TYPES.includes(text as SageInstitutionType)) {
    invalidInput('Unknown institution type')
  }
  return text as SageInstitutionType
}

function requireProfileFamily(value: unknown): SageK6ProfileFamily {
  const text = requireText(value, 'profileFamily')
  if (!SAGE_K6_PROFILE_FAMILIES.includes(text as SageK6ProfileFamily)) {
    invalidInput('K6 profile family must be civic_services_office or regulator')
  }
  return text as SageK6ProfileFamily
}

function requireLanguageMode(value: unknown): SageOfficialLanguageMode {
  const text = requireText(value, 'officialLanguageRequirements')
  if (!SAGE_OFFICIAL_LANGUAGE_MODES.includes(text as SageOfficialLanguageMode)) {
    invalidInput('Official language requirements must be en-CA, fr-CA, or both')
  }
  return text as SageOfficialLanguageMode
}

function requireClearTier(value: unknown): SageClearTier {
  if (value !== 1 && value !== 2 && value !== 3 && value !== 4) {
    invalidInput('CLEAR sensitivity tier must be 1, 2, 3, or 4')
  }
  return value
}

function mergeMandatoryEvidence(
  overlay: Partial<Record<SageClearTier, readonly string[]>> | undefined,
): Record<SageClearTier, readonly string[]> {
  const merged: Record<SageClearTier, readonly string[]> = {
    1: [...CANONICAL_TIER_PACKAGE[1]],
    2: [...CANONICAL_TIER_PACKAGE[2]],
    3: [...CANONICAL_TIER_PACKAGE[3]],
    4: [...CANONICAL_TIER_PACKAGE[4]],
  }
  if (!overlay) return merged
  for (const tier of [1, 2, 3, 4] as const) {
    const requested = overlay[tier]
    if (!requested) continue
    const missing = CANONICAL_TIER_PACKAGE[tier].filter((element) => !requested.includes(element))
    if (missing.length) {
      deny(
        `Configuration cannot weaken canonical tier ${tier} evidence obligations: ${missing.join(', ')}`,
      )
    }
    merged[tier] = [...requested]
  }
  return merged
}

function bindAdapters(
  adapters: SageInstitutionConfigurationInput['sourceAdapters'],
): SageSourceAdapterBinding[] {
  const requested = adapters?.length
    ? adapters
    : [{ adapterKind: 'manual_source_register' as const, copyByDefault: false }]
  return requested.map((adapter, index) => {
    if (!SAGE_SOURCE_ADAPTER_KINDS.includes(adapter.adapterKind)) {
      invalidInput(`sourceAdapters[${index}] is not a known adapter`)
    }
    if (adapter.adapterKind !== 'manual_source_register') {
      deny('Manual source register is required first; M365/SharePoint adapter is not authorized in this pass')
    }
    if (adapter.copyByDefault === true) {
      deny('Unauthorized source copy is refused; reference-before-copy remains required')
    }
    return {
      adapterKind: 'manual_source_register',
      copyByDefault: false,
      referenceBeforeCopy: true,
      authorizedCopyRequiresInstrument: true,
    }
  })
}

function assertConstitutionalOverrides(input: SageInstitutionConfigurationInput): void {
  assertNoClearScore(input, 'Institution configuration')
  if (input.clearAddsScore === true) {
    deny('Configuration cannot add a CLEAR score')
  }
  if (input.humanAdoptionRequired === false) {
    deny('Configuration cannot override the human-adoption invariant')
  }
  for (const domain of input.highRiskDomainExtensions ?? []) {
    if ((SAGE_HIGH_RISK_DOMAIN_EXCLUSIONS as readonly string[]).includes(domain)) {
      deny(`High-risk domain extension is excluded until separately qualified: ${domain}`)
    }
    deny(`Unknown high-risk domain extension refused: ${domain}`)
  }
}

function digestConfiguration(config: SageInstitutionConfiguration): string {
  return sha256Hex(
    canonicalJsonStringify({
      configurationId: config.configurationId,
      institutionId: config.institutionId,
      institutionType: config.institutionType,
      profileFamily: config.profileFamily,
      organizationBoundary: config.organizationBoundary,
      version: config.version,
      effectiveAt: config.effectiveAt,
      riskProfile: config.riskProfile,
      officialLanguageRequirements: config.officialLanguageRequirements,
      approvalRules: config.approvalRules,
      functionMappings: config.functionMappings,
      mandatoryEvidenceByTier: config.mandatoryEvidenceByTier,
      retentionRules: config.retentionRules,
      sourceAdapters: config.sourceAdapters,
      invariants: config.invariants,
    }),
  )
}

export class SageInstitutionConfigurationService {
  private readonly versions = new Map<string, SageInstitutionConfiguration[]>()
  private readonly active = new Map<string, SageInstitutionConfiguration>()

  constructor(
    private readonly authority: SageInstitutionalAuthorityService,
    private readonly holds?: SageInstitutionalLegalHoldRegistry,
  ) {}

  preview(input: SageInstitutionConfigurationInput): SageInstitutionConfiguration {
    return this.buildDraft(input, 1, null, 'preview')
  }

  validate(
    actor: SageInstitutionalActor,
    input: SageInstitutionConfigurationInput,
    at: string,
  ): { configuration: SageInstitutionConfiguration; receipt: SageConfigurationValidationReceipt } {
    parseUtcTimestamp(at, 'validatedAt')
    this.assertApprover(actor, input, at)
    const draft = this.buildDraft(input, this.nextVersion(input.institutionId), this.currentVersion(input.institutionId), 'validated')
    const receipt: SageConfigurationValidationReceipt = {
      configurationId: draft.configurationId,
      institutionId: draft.institutionId,
      version: draft.version,
      validatedAt: at,
      digest: digestConfiguration(draft),
      accepted: true,
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    draft.validationReceipt = receipt.digest
    return { configuration: cloneJson(draft), receipt }
  }

  apply(
    actor: SageInstitutionalActor,
    input: SageInstitutionConfigurationInput,
    at: string,
  ): SageInstitutionConfiguration {
    const { configuration } = this.validate(actor, input, at)
    this.holds?.assertRewriteAllowed(
      configuration.institutionId,
      'institution_configuration',
      configuration.configurationId,
    )
    const stored: SageInstitutionConfiguration = {
      ...configuration,
      status: 'active',
      reversionVersion: this.currentVersion(configuration.institutionId),
    }
    const history = this.versions.get(stored.institutionId) ?? []
    history.push(cloneJson(stored))
    this.versions.set(stored.institutionId, history)
    this.active.set(stored.institutionId, stored)
    return cloneJson(stored)
  }

  revert(
    actor: SageInstitutionalActor,
    input: { institutionId: string; configurationId: string; at: string },
  ): SageInstitutionConfiguration {
    parseUtcTimestamp(input.at, 'at')
    const current = this.requireActive(input.institutionId)
    if (current.configurationId !== requireFictionalId(input.configurationId, 'configurationId')) {
      deny('Revert must name the active configuration')
    }
    this.assertApprover(
      actor,
      {
        institutionId: input.institutionId,
        configurationId: current.configurationId,
        approvalActorId: actor.principalId,
      },
      input.at,
    )
    this.holds?.assertRewriteAllowed(
      current.institutionId,
      'institution_configuration',
      current.configurationId,
    )
    if (current.reversionVersion == null) {
      deny('No prior configuration version is available to revert to')
    }
    const history = this.versions.get(current.institutionId) ?? []
    const prior = [...history].reverse().find((entry) => entry.version === current.reversionVersion)
    if (!prior) notFound('Prior configuration version')
    const restored: SageInstitutionConfiguration = {
      ...cloneJson(prior),
      status: 'active',
      reversionVersion: current.version,
    }
    current.status = 'reverted'
    history.push(cloneJson(restored))
    this.active.set(current.institutionId, restored)
    return cloneJson(restored)
  }

  getActive(institutionId: string): SageInstitutionConfiguration {
    return cloneJson(this.requireActive(institutionId))
  }

  listVersions(institutionId: string): SageInstitutionConfiguration[] {
    return (this.versions.get(requireFictionalId(institutionId, 'institutionId')) ?? []).map(cloneJson)
  }

  snapshot(): SageInstitutionConfigurationSnapshot {
    return {
      versions: [...this.versions.entries()].map(([institutionId, history]) => [
        institutionId,
        history.map(cloneJson),
      ]),
      active: [...this.active.values()].map(cloneJson),
    }
  }

  restore(snapshot: SageInstitutionConfigurationSnapshot): void {
    this.versions.clear()
    this.active.clear()
    for (const [institutionId, history] of snapshot.versions) {
      this.versions.set(institutionId, history.map(cloneJson))
    }
    for (const configuration of snapshot.active) {
      this.active.set(configuration.institutionId, cloneJson(configuration))
    }
  }

  /**
   * Two institution families must run on this same service class.
   * A per-client subclass or forked kernel is refused.
   */
  assertUnchangedCore(other: SageInstitutionConfigurationService): void {
    if (other.constructor !== SageInstitutionConfigurationService) {
      deny('Institution profiles must run on the unchanged configuration core')
    }
  }

  destroy(institutionId: string, configurationId: string): void {
    this.holds?.assertDestroyAllowed(institutionId, 'institution_configuration', configurationId)
    const current = this.active.get(institutionId)
    if (!current || current.configurationId !== configurationId) notFound('Institution configuration')
    this.active.delete(institutionId)
  }

  private buildDraft(
    input: SageInstitutionConfigurationInput,
    version: number,
    reversionVersion: number | null,
    status: SageInstitutionConfiguration['status'],
  ): SageInstitutionConfiguration {
    assertFictionalMark(input)
    assertConstitutionalOverrides(input)
    parseUtcTimestamp(input.effectiveAt, 'effectiveAt')
    if (!input.functionMappings.length) invalidInput('functionMappings must not be empty')
    const mappings = input.functionMappings.map((mapping, index) => ({
      functionId: requireText(mapping.functionId, `functionMappings[${index}].functionId`),
      positionId: requireFictionalId(mapping.positionId, `functionMappings[${index}].positionId`),
      permittedActions: mapping.permittedActions.map((action, i) =>
        requireText(action, `functionMappings[${index}].permittedActions[${i}]`),
      ),
    }))
    if (input.retentionRules.retainAdoptedRecordsDays < 1 || input.retentionRules.retainWorkingNotesDays < 1) {
      invalidInput('Retention periods must be positive')
    }
    return {
      configurationId: requireFictionalId(input.configurationId, 'configurationId'),
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      institutionType: requireInstitutionType(input.institutionType),
      profileFamily: requireProfileFamily(input.profileFamily),
      organizationBoundary: requireText(input.organizationBoundary, 'organizationBoundary'),
      version,
      effectiveAt: input.effectiveAt,
      riskProfile: {
        defaultClearTier: requireClearTier(input.riskProfile.defaultClearTier),
        privacySensitivity: requireText(input.riskProfile.privacySensitivity, 'privacySensitivity'),
        highRiskOverridesForbidden: true,
      },
      officialLanguageRequirements: requireLanguageMode(input.officialLanguageRequirements),
      approvalRules: {
        humanAdoptionRequired: true,
        draftAuthorCannotApprove: true,
        facilitatorCannotRatify: true,
        adminCannotSubstituteMandate: true,
        tier4IndependentReviewRequired: true,
      },
      functionMappings: mappings,
      mandatoryEvidenceByTier: mergeMandatoryEvidence(input.mandatoryEvidenceByTier),
      retentionRules: {
        retainAdoptedRecordsDays: input.retentionRules.retainAdoptedRecordsDays,
        retainWorkingNotesDays: input.retentionRules.retainWorkingNotesDays,
        legalHoldOverridesDestruction: true,
      },
      sourceAdapters: bindAdapters(input.sourceAdapters),
      approvalActorId: requireFictionalId(input.approvalActorId, 'approvalActorId'),
      validationReceipt: '',
      reversionVersion,
      status,
      invariants: cloneJson(SAGE_CONSTITUTIONAL_INVARIANTS),
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
  }

  private assertApprover(
    actor: SageInstitutionalActor,
    input: { institutionId: string; configurationId: string; approvalActorId: string },
    at: string,
  ): void {
    if (actor.institutionId !== input.institutionId) {
      orgBoundary('Cross-institution configuration refused')
    }
    if (actor.principalId !== input.approvalActorId) {
      deny('Configuration approvalActorId must match the acting principal')
    }
    this.authority.assertConsequentialAction(actor, {
      institutionId: input.institutionId,
      principalId: actor.principalId,
      action: 'approve',
      resourceId: input.configurationId,
      commitAt: at,
    })
  }

  private currentVersion(institutionId: string): number | null {
    return this.active.get(institutionId)?.version ?? null
  }

  private nextVersion(institutionId: string): number {
    const history = this.versions.get(institutionId) ?? []
    return history.reduce((max, entry) => Math.max(max, entry.version), 0) + 1
  }

  private requireActive(institutionId: string): SageInstitutionConfiguration {
    const current = this.active.get(requireFictionalId(institutionId, 'institutionId'))
    if (!current) notFound('Institution configuration')
    return current
  }
}

export function configurationHasRequiredFields(config: SageInstitutionConfiguration): boolean {
  const required: (keyof SageInstitutionConfiguration)[] = [
    'institutionType',
    'profileFamily',
    'organizationBoundary',
    'version',
    'effectiveAt',
    'riskProfile',
    'officialLanguageRequirements',
    'approvalRules',
    'functionMappings',
    'mandatoryEvidenceByTier',
    'retentionRules',
    'sourceAdapters',
    'approvalActorId',
    'validationReceipt',
    'reversionVersion',
  ]
  return required.every((key) => key in config)
}

export function configurationDigest(config: SageInstitutionConfiguration): string {
  return digestConfiguration(config)
}

export function refuseCustomerSpecificKernel(): never {
  conflict('Customer-specific code branch refused; profiles run on the unchanged core')
}
