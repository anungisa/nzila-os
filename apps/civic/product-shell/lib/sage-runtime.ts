/**
 * Local fictional SAGE runtime for the CIVIC product shell.
 * Consumes versioned K1–K8 services from @nzila/sage-core.
 * Does not duplicate mandate, CLEAR, decision, or exit logic.
 */
import {
  FICTIONAL_K6_CIVIC_SERVICES_PROFILE,
  FICTIONAL_P01_ALDER,
  SAGE_FICTIONAL_LABEL,
  SageAccountabilityChainService,
  SageClearMethodService,
  SageDecisionAndAdoptionService,
  SageExportAndExitService,
  SageInstitutionConfigurationService,
  SageInstitutionalAuthorityService,
  SageInterpretiveChainService,
  SageSourceAttestationService,
  assertNoClearScore,
  canonicalMethodContract,
  spendDisplay,
  type SageClearQuestion,
  type SageCustomerReadableExitPackage,
  type SageExecutiveBrief,
  type SageInstitutionalActor,
  type SageInstitutionalDecisionRecord,
  type SageInstitutionalMandate,
  type SageInterpretiveClaim,
  type SageSourceAttestation,
} from '@nzila/sage-core'
import {
  CIVIC_SHELL_INSTITUTION_ID,
  CIVIC_SHELL_NOW,
  CIVIC_SHELL_RESOURCE_ID,
  CIVIC_SHELL_WORKSPACE_ID,
} from './constants'
import { CIVIC_PERSONAS, type CivicPersona } from './personas'

const F = { fictional: true as const, fictionalLabel: SAGE_FICTIONAL_LABEL }

export type CivicSageRuntime = {
  authority: SageInstitutionalAuthorityService
  sources: SageSourceAttestationService
  interpretations: SageInterpretiveChainService
  decisions: SageDecisionAndAdoptionService
  clear: SageClearMethodService
  accountability: SageAccountabilityChainService
  configuration: SageInstitutionConfigurationService
  exit: SageExportAndExitService
}

let cached: CivicSageRuntime | null = null

function actorFromPersona(persona: CivicPersona): SageInstitutionalActor {
  return {
    principalId: persona.operatorId,
    institutionId: CIVIC_SHELL_INSTITUTION_ID,
    actorKind: persona.actorKind,
    institutionPositionId: persona.positionId,
    applicationRoles: persona.applicationRoles,
    authenticated: persona.actorKind !== 'system',
    ...F,
  }
}

function seedMandate(
  authority: SageInstitutionalAuthorityService,
  persona: CivicPersona,
): void {
  if (!persona.mandateId || !persona.mandateKind) return
  authority.attestSeedMandate({
    id: persona.mandateId,
    institutionId: CIVIC_SHELL_INSTITUTION_ID,
    mandateInstrumentRef: `SYN-INS-${persona.id}`,
    instrumentVersion: '2026.1',
    institutionPositionId: persona.positionId,
    principalId: persona.operatorId,
    permittedActionSet: persona.permittedActions.length
      ? persona.permittedActions
      : ['review'],
    resourceScope: [CIVIC_SHELL_RESOURCE_ID],
    effectiveAt: persona.mandateKind === 'acting' ? '2026-03-01T00:00:00Z' : '2026-01-15T00:00:00Z',
    expiresAt: persona.mandateKind === 'acting' ? '2026-03-31T00:00:00Z' : '2026-12-31T00:00:00Z',
    issuer: 'Fictional Alder Council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-15T00:00:00Z',
    adoptionBasis: `Fictional ${persona.categoryEn} instrument`,
    mandateKind: persona.mandateKind,
    predecessorMandateId: persona.mandateKind === 'succession' ? 'SYN-MAN-P01-CUR' : null,
    successorOfPrincipalId: persona.mandateKind === 'succession' ? 'SYN-ACT-P01-DIR' : null,
  })
}

export function createCivicSageRuntime(): CivicSageRuntime {
  const authority = new SageInstitutionalAuthorityService()
  const sources = new SageSourceAttestationService(authority)
  const interpretations = new SageInterpretiveChainService(authority, sources)
  const decisions = new SageDecisionAndAdoptionService(authority)
  const clear = new SageClearMethodService()
  const accountability = new SageAccountabilityChainService(
    authority,
    sources,
    interpretations,
    decisions,
  )
  const configuration = new SageInstitutionConfigurationService(authority)
  const exit = new SageExportAndExitService(authority, sources)

  const director = actorFromPersona(CIVIC_PERSONAS[0])
  authority.registerActor(director)
  authority.attestSeedMandate(FICTIONAL_P01_ALDER.currentMandate)
  authority.attestSeedMandate(FICTIONAL_P01_ALDER.historicMandate)
  authority.attestSeedMandate({
    id: 'SYN-MAN-P01-EXIT',
    institutionId: CIVIC_SHELL_INSTITUTION_ID,
    mandateInstrumentRef: 'SYN-INS-P01-EXIT',
    instrumentVersion: '2026.1',
    institutionPositionId: 'SYN-POS-P01-DIR',
    principalId: 'SYN-ACT-P01-DIR',
    permittedActionSet: ['ratify'],
    resourceScope: ['SYN-EXIT-P01'],
    effectiveAt: '2026-01-15T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    issuer: 'Fictional Alder Council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-15T00:00:00Z',
    adoptionBasis: 'Fictional exit-package ratification instrument',
    mandateKind: 'ordinary',
  })

  for (const persona of CIVIC_PERSONAS) {
    if (persona.operatorId === director.principalId) continue
    authority.registerActor(actorFromPersona(persona))
    if (persona.id !== 'PERSONA-01') seedMandate(authority, persona)
  }

  for (const source of Object.values(FICTIONAL_P01_ALDER.sources)) {
    sources.register(director, source)
  }
  sources.register(director, {
    sourceId: 'SYN-SRC-P01-PRIV',
    institutionId: CIVIC_SHELL_INSTITUTION_ID,
    sourceLocator: 'synthetic:alder/legal-privilege-note',
    systemOfRecord: 'synthetic:alder-records',
    sourceOwner: CIVIC_SHELL_INSTITUTION_ID,
    authorityClass: 'institution_attested_record',
    sourceVersion: '1',
    occurredAt: '2026-02-01T00:00:00Z',
    capturedAt: '2026-02-01T00:00:00Z',
    accessBasis: 'fictional-legal-register',
    sensitivity: 'legal_privilege',
    ...F,
  })

  clear.openQuestion(director, {
    questionId: 'SYN-Q-P01-EXT',
    institutionId: CIVIC_SHELL_INSTITUTION_ID,
    institutionalQuestion:
      'Should the fictional Alder office extend the workflow redesign by CAD 15,000 under the current CAD 30,000 threshold?',
    scopeAndExclusions: 'Fictional Alder Civic Services Office redesign only. No real client data.',
    accountableOwnerId: 'SYN-ACT-CIV-OWN',
    tier: 3,
    packageElements: [
      'institutional_question',
      'scope_and_exclusions',
      'service_or_process_owner',
      'evidence_source_register',
      'confidence_level',
      'uncertainty_and_next_evidence',
      'authority_or_policy_basis',
      'privacy_atip_screen',
      'inclusion_screen_where_relevant',
      'accountable_function_review',
    ],
    sourceIds: ['SYN-SRC-P01-APPR', 'SYN-SRC-P01-RCPT'],
    inclusionFlags: ['official-languages-review'],
    createdAt: CIVIC_SHELL_NOW,
    ...F,
  })
  clear.recordPillarFinding(director, {
    questionId: 'SYN-Q-P01-EXT',
    pillar: 'evidence',
    statement: 'Historic approval is attested. Training receipt is not acceptance. Spend is missing.',
    confidence: 'moderate',
    rubric: [
      { dimension: 'provenance', note: 'Council minutes locator is pinned.' },
      { dimension: 'completeness', note: 'Spend source is missing.' },
    ],
    uncertainty: 'Competing delay interpretations remain open.',
  })

  interpretations.draft(director, {
    questionId: 'SYN-Q-P01-EXT',
    claimId: 'SYN-CLM-P01-DELAY',
    institutionId: CIVIC_SHELL_INSTITUTION_ID,
    sourceIds: ['SYN-SRC-P01-DLY-A', 'SYN-SRC-P01-DLY-B'],
    assertionKind: 'interpretation',
    confidence: 'low',
    statement: 'Delay cause remains contested between fictional staffing and knowledge-transfer notes.',
    uncertainty: 'Neither note is independently attested as causal.',
    draftedAt: CIVIC_SHELL_NOW,
    ...F,
  })

  decisions.draft(director, {
    decisionId: 'SYN-DEC-P01-DRAFT',
    institutionId: CIVIC_SHELL_INSTITUTION_ID,
    resourceId: CIVIC_SHELL_RESOURCE_ID,
    title: 'FICTIONAL proposed CAD 15,000 redesign extension',
    body: 'The executive must decide. Historic CAD 40,000 approval remains historically valid. Current threshold is CAD 30,000.',
    documentVersion: '0.1',
    references: ['SYN-SRC-P01-APPR', 'SYN-Q-P01-EXT'],
    draftedAt: CIVIC_SHELL_NOW,
    ...F,
  })

  try {
    accountability.open(director, {
      chainId: 'SYN-ACC-P01',
      institutionId: CIVIC_SHELL_INSTITUTION_ID,
      institutionalObjectiveId: 'SYN-OBJ-P01-REDESIGN',
      mandateRef: 'SYN-MAN-P01-CUR',
      interventionId: 'SYN-INT-P01-REDESIGN',
      authorizationRef: 'SYN-INS-P01-DEL-30K',
      ownerId: director.principalId,
      resourceId: CIVIC_SHELL_RESOURCE_ID,
      openedAt: CIVIC_SHELL_NOW,
      ...F,
    })
  } catch {
    // Opening may require additional recorded fields; reports then fail closed.
  }

  configuration.preview(FICTIONAL_K6_CIVIC_SERVICES_PROFILE)
  exit.recordConsent({
    institutionId: CIVIC_SHELL_INSTITUTION_ID,
    workspaceId: CIVIC_SHELL_WORKSPACE_ID,
    consentedAt: CIVIC_SHELL_NOW,
  })

  const runtime = {
    authority,
    sources,
    interpretations,
    decisions,
    clear,
    accountability,
    configuration,
    exit,
  }
  assertNoClearScore(canonicalMethodContract(), 'CIVIC shell method contract')
  return runtime
}

export function getCivicSageRuntime(): CivicSageRuntime {
  if (!cached) cached = createCivicSageRuntime()
  return cached
}

export function resetCivicSageRuntime(): void {
  cached = null
}

export function actorFor(persona: CivicPersona): SageInstitutionalActor {
  const runtime = getCivicSageRuntime()
  const found = runtime.authority
    .listActors(CIVIC_SHELL_INSTITUTION_ID)
    .find((actor) => actor.principalId === persona.operatorId)
  if (!found) {
    throw new Error(`Fictional actor ${persona.operatorId} is not registered`)
  }
  return found
}

export function mandatesFor(persona: CivicPersona): SageInstitutionalMandate[] {
  return getCivicSageRuntime()
    .authority.listMandates(CIVIC_SHELL_INSTITUTION_ID)
    .filter((mandate) => mandate.principalId === persona.operatorId)
}

export function listQuestions(): SageClearQuestion[] {
  return getCivicSageRuntime().clear.list(CIVIC_SHELL_INSTITUTION_ID)
}

export function listSources(): SageSourceAttestation[] {
  return getCivicSageRuntime().sources.list(CIVIC_SHELL_INSTITUTION_ID)
}

export function listClaims(): SageInterpretiveClaim[] {
  return getCivicSageRuntime().interpretations.list(CIVIC_SHELL_INSTITUTION_ID)
}

export function listDecisions(): SageInstitutionalDecisionRecord[] {
  return getCivicSageRuntime().decisions.list(CIVIC_SHELL_INSTITUTION_ID)
}

export function methodContract() {
  const contract = canonicalMethodContract()
  assertNoClearScore(contract, 'CIVIC CLEAR view')
  return contract
}

export function tryExecutiveBrief(): SageExecutiveBrief | { unavailable: true; reason: string } {
  try {
    return getCivicSageRuntime().accountability.executiveBrief(
      CIVIC_SHELL_INSTITUTION_ID,
      'SYN-ACC-P01',
    )
  } catch (error) {
    return {
      unavailable: true,
      reason: error instanceof Error ? error.message : 'Executive brief unavailable',
    }
  }
}

export function missingSpendLabel(): string {
  return spendDisplay({
    state: 'missing',
    amountCad: null,
    sourceId: 'SYN-SRC-P01-SPEND',
    invented: false,
    withinBudgetInferred: false,
  })
}

export function previewExitPackage(): SageCustomerReadableExitPackage | { unavailable: true; reason: string } {
  try {
    const runtime = getCivicSageRuntime()
    const sponsor = actorFor(CIVIC_PERSONAS[0])
    return runtime.exit.materialize(
      sponsor,
      {
        packageId: 'SYN-EXIT-P01',
        tenantId: CIVIC_SHELL_INSTITUTION_ID,
        workspaceId: CIVIC_SHELL_WORKSPACE_ID,
        contentVersion: '1',
        generatedAt: CIVIC_SHELL_NOW,
        auditCorrelationId: 'SYN-AUD-P01-EXIT',
        sourceIds: ['SYN-SRC-P01-APPR'],
        ...F,
      },
      runtime.decisions.list(CIVIC_SHELL_INSTITUTION_ID).filter((item) => item.disposition === 'adopted'),
    )
  } catch (error) {
    return {
      unavailable: true,
      reason: error instanceof Error ? error.message : 'Exit package unavailable',
    }
  }
}
