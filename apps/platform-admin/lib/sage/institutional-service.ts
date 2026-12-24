/**
 * Platform Admin — SAGE K1–K8 institutional operator service (server-only)
 *
 * Fail-closed wrappers around the additive sage-core contracts. Workspace
 * access uses the existing SAGE org/workspace checks. Consequential actions
 * require a registered fictional actor and an effective mandate. Authentication,
 * tenant admin, and platform role cannot substitute. CLEAR scores are rejected.
 */
import 'server-only'
import {
  SAGE_FICTIONAL_LABEL,
  SageInstitutionalContractStore,
  SageServiceError,
  assertClearCanon,
  assertNoClearScore,
  canonicalMethodContract,
  canonicalMethodDigest,
  type SageInstitutionalActor,
  type SageMandateMintRequest,
} from '@nzila/sage-core'
import { createSageServiceContext, resolveSageActorKind, type SageActorScope } from './runtime'
import { getSageWorkspaceForScope } from './workspace-service'
import {
  fictionalInstitutionId,
  fictionalPrincipalId,
  fictionalWorkspaceKey,
} from './institutional-ids'
import { loadInstitutionalSnapshot, saveInstitutionalSnapshot } from './institutional-persistence'

const F = { fictional: true as const, fictionalLabel: SAGE_FICTIONAL_LABEL }

function requireClassifiedScope(scope: SageActorScope): void {
  resolveSageActorKind(scope)
  createSageServiceContext(scope)
}

async function requireWorkspace(scope: SageActorScope, workspaceId: string) {
  requireClassifiedScope(scope)
  const workspace = await getSageWorkspaceForScope(scope, workspaceId)
  if (!workspace) return null
  return workspace
}

async function loadStore(scope: SageActorScope, workspaceId: string): Promise<SageInstitutionalContractStore> {
  const store = new SageInstitutionalContractStore()
  const snapshot = await loadInstitutionalSnapshot(scope.orgId, workspaceId)
  if (snapshot) store.restore(snapshot)
  return store
}

async function persistStore(
  scope: SageActorScope,
  workspaceId: string,
  store: SageInstitutionalContractStore,
): Promise<void> {
  await saveInstitutionalSnapshot(
    scope.orgId,
    workspaceId,
    fictionalInstitutionId(workspaceId),
    store.snapshot(),
  )
}

function sessionActor(
  scope: SageActorScope,
  store: SageInstitutionalContractStore,
  workspaceId: string,
): SageInstitutionalActor {
  const principalId = fictionalPrincipalId(scope.actorId)
  const institutionId = fictionalInstitutionId(workspaceId)
  const registered = store.authority.getActor(principalId)
  if (registered) {
    if (registered.institutionId !== institutionId) {
      throw new SageServiceError('ORG_BOUNDARY', 'Registered institutional actor is bound to another institution')
    }
    return registered
  }
  throw new SageServiceError(
    'FORBIDDEN',
    'Institutional actor is not registered; authentication cannot substitute for a mandate-bound actor',
  )
}

function actorKindFromScope(scope: SageActorScope): SageInstitutionalActor['actorKind'] {
  const kind = resolveSageActorKind(scope)
  if (kind === 'human') return 'human'
  if (kind === 'system' || kind === 'service') return 'system'
  return 'system'
}

function registeredInstitutionalActor(
  store: SageInstitutionalContractStore,
  workspaceId: string,
  principalId: string,
): SageInstitutionalActor {
  const institutionId = fictionalInstitutionId(workspaceId)
  const registered = store.authority.getActor(principalId)
  if (!registered) {
    throw new SageServiceError(
      'FORBIDDEN',
      'Institutional actor is not registered; authentication cannot substitute for a mandate-bound actor',
    )
  }
  if (registered.institutionId !== institutionId) {
    throw new SageServiceError('ORG_BOUNDARY', 'Registered institutional actor is bound to another institution')
  }
  return registered
}

export async function getInstitutionalOverviewForScope(scope: SageActorScope, workspaceId: string) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  const store = await loadStore(scope, workspaceId)
  const institutionId = fictionalInstitutionId(workspaceId)
  const method = canonicalMethodContract()
  assertClearCanon(method, 'Canonical method')
  let configuration = null
  try {
    configuration = store.configuration.getActive(institutionId)
  } catch {
    configuration = null
  }
  return {
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
    institutionId,
    fictionalWorkspaceId: fictionalWorkspaceKey(workspaceId),
    principalId: fictionalPrincipalId(scope.actorId),
    actors: store.authority.listActors(institutionId),
    mandates: store.authority.listMandates(institutionId),
    sources: store.sources.list(institutionId),
    sourceConflicts: store.sources.listConflicts(institutionId),
    claims: store.interpretations.list(institutionId),
    decisions: store.decisions.list(institutionId),
    chains: store.accountability.list(institutionId),
    questions: store.clear.list(institutionId),
    configuration,
    configurationVersions: store.configuration.listVersions(institutionId),
    consent: store.exportExit.getConsent(institutionId, fictionalWorkspaceKey(workspaceId)),
    recipientGrants: store.exportExit
      .snapshot()
      .grants.filter((grant) => grant.institutionId === institutionId),
    sourceRestrictions: store.exportExit
      .snapshot()
      .sourceRestrictions.filter(([sourceId]) =>
        store.sources.list(institutionId).some((source) => source.sourceId === sourceId),
      )
      .map(([sourceId, status]) => ({ sourceId, status })),
    exitPackages: store.exportExit.listPackages(institutionId),
    method: {
      ...method,
      digest: canonicalMethodDigest(),
      clearAddsScore: false as const,
    },
  }
}

export async function registerInstitutionalActorForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { institutionPositionId: string; applicationRoles?: string[]; actorKind?: SageInstitutionalActor['actorKind'] },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Actor registration')
  const store = await loadStore(scope, workspaceId)
  const actor = store.authority.registerActor({
    principalId: fictionalPrincipalId(scope.actorId),
    institutionId: fictionalInstitutionId(workspaceId),
    actorKind: input.actorKind ?? actorKindFromScope(scope),
    institutionPositionId: input.institutionPositionId,
    applicationRoles: input.applicationRoles ?? [scope.orgRole],
    authenticated: true,
    ...F,
  })
  await persistStore(scope, workspaceId, store)
  return actor
}

export async function registerDistinctInstitutionalActorForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    principalId: string
    institutionPositionId: string
    actorKind: SageInstitutionalActor['actorKind']
    applicationRoles?: string[]
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Distinct actor registration')
  const store = await loadStore(scope, workspaceId)
  const session = sessionActor(scope, store, workspaceId)
  if (input.principalId === session.principalId) {
    throw new SageServiceError(
      'FORBIDDEN',
      'A distinct institutional actor must use a principal other than the signed-in session actor',
    )
  }
  const actor = store.authority.registerActor({
    principalId: input.principalId,
    institutionId: fictionalInstitutionId(workspaceId),
    actorKind: input.actorKind,
    institutionPositionId: input.institutionPositionId,
    applicationRoles: input.applicationRoles ?? [],
    authenticated: false,
    ...F,
  })
  await persistStore(scope, workspaceId, store)
  return actor
}

export async function seedInstitutionalMandateForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Omit<SageMandateMintRequest, 'institutionId' | 'principalId' | 'fictional' | 'fictionalLabel'> & {
    principalId?: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Seed mandate')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  if (actor.actorKind !== 'human') {
    throw new SageServiceError('FORBIDDEN', 'Only a human actor may attest a seed mandate')
  }
  const mandate = store.authority.attestSeedMandate({
    ...input,
    institutionId: fictionalInstitutionId(workspaceId),
    principalId: input.principalId ?? actor.principalId,
    mandateKind: input.mandateKind ?? 'ordinary',
  })
  await persistStore(scope, workspaceId, store)
  return mandate
}

export async function recordActingMandateForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Omit<SageMandateMintRequest, 'institutionId' | 'fictional' | 'fictionalLabel' | 'mandateKind'> & {
    principalId: string
    predecessorMandateId: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Acting mandate')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const mandate = store.authority.recordActingMandate(actor, {
    ...input,
    institutionId: fictionalInstitutionId(workspaceId),
    mandateKind: 'acting',
  })
  await persistStore(scope, workspaceId, store)
  return mandate
}

export async function recordSuccessionMandateForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Omit<SageMandateMintRequest, 'institutionId' | 'fictional' | 'fictionalLabel' | 'mandateKind'> & {
    principalId: string
    predecessorMandateId: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Succession mandate')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const mandate = store.authority.recordSuccession(actor, {
    ...input,
    institutionId: fictionalInstitutionId(workspaceId),
    mandateKind: 'succession',
  })
  await persistStore(scope, workspaceId, store)
  return mandate
}

export async function assertInstitutionalMandateForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { action: string; resourceId: string; commitAt: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Mandate assertion')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  return store.authority.assertConsequentialAction(actor, {
    institutionId: fictionalInstitutionId(workspaceId),
    principalId: actor.principalId,
    action: input.action,
    resourceId: input.resourceId,
    commitAt: input.commitAt,
  })
}

export async function revokeInstitutionalMandateForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { mandateId: string; revokedAt: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Mandate revocation')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const mandate = store.authority.revokeMandate({
    mandateId: input.mandateId,
    revokedAt: input.revokedAt,
    actor,
  })
  await persistStore(scope, workspaceId, store)
  return mandate
}

export async function registerInstitutionalSourceForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Record<string, unknown>,
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Source registration')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const source = store.sources.register(actor, {
    ...(input as object),
    institutionId: fictionalInstitutionId(workspaceId),
    ...F,
  } as never)
  await persistStore(scope, workspaceId, store)
  return source
}

export async function recordMissingInstitutionalSourceForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { sourceId: string; capturedAt: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Missing source')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const source = store.sources.recordMissing({
    sourceId: input.sourceId,
    institutionId: fictionalInstitutionId(workspaceId),
    capturedAt: input.capturedAt,
    actorId: actor.principalId,
  })
  await persistStore(scope, workspaceId, store)
  return source
}

export async function attestInstitutionalSourceForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    sourceId: string
    resourceId: string
    authorityInstrumentRef: string
    attestedAt: string
    expectedOwner: string
    expectedVersion: string
    expectedOccurredAt: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Source attestation')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const source = store.sources.attest(actor, {
    ...input,
    institutionId: fictionalInstitutionId(workspaceId),
  })
  await persistStore(scope, workspaceId, store)
  return source
}

export async function transferInstitutionalSourceCustodyForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    sourceId: string
    resourceId: string
    successorInstrumentRef: string
    newOwner: string
    at: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Source custody transfer')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const source = store.sources.transferCustody({
    actor,
    sourceId: input.sourceId,
    institutionId: fictionalInstitutionId(workspaceId),
    resourceId: input.resourceId,
    successorInstrumentRef: input.successorInstrumentRef,
    newOwner: input.newOwner,
    at: input.at,
  })
  await persistStore(scope, workspaceId, store)
  return source
}

export async function draftInterpretiveClaimForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Record<string, unknown>,
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Interpretive draft')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const claim = store.interpretations.draft(actor, {
    ...(input as object),
    institutionId: fictionalInstitutionId(workspaceId),
    ...F,
  } as never)
  await persistStore(scope, workspaceId, store)
  return claim
}

export async function challengeInterpretiveClaimForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { claimId: string; counterClaimId: string; commentary: string; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Interpretive challenge')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const claim = store.interpretations.challenge({ actor, ...input })
  await persistStore(scope, workspaceId, store)
  return claim
}

export async function markInterpretiveClaimUnresolvedForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { claimId: string; uncertainty: string; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Unresolved interpretation')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const claim = store.interpretations.markUnresolved({ actor, ...input })
  await persistStore(scope, workspaceId, store)
  return claim
}

export async function adoptInterpretiveClaimForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    claimId: string
    adoptedClaimId: string
    resourceId: string
    decisionRecordId: string
    at: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Interpretive adoption')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const claim = store.interpretations.adopt({ actor, ...input })
  await persistStore(scope, workspaceId, store)
  return claim
}

export async function draftInstitutionalDecisionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Record<string, unknown> & { draftedByPrincipalId?: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Decision draft')
  const store = await loadStore(scope, workspaceId)
  const session = sessionActor(scope, store, workspaceId)
  const drafter = input.draftedByPrincipalId
    ? registeredInstitutionalActor(store, workspaceId, input.draftedByPrincipalId)
    : session
  const { draftedByPrincipalId: _draftedByPrincipalId, ...draftInput } = input
  const decision = store.decisions.draft(drafter, {
    ...(draftInput as object),
    institutionId: fictionalInstitutionId(workspaceId),
    ...F,
  } as never)
  await persistStore(scope, workspaceId, store)
  return decision
}

export async function adoptInstitutionalDecisionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { decisionId: string; adoptedDecisionId: string; at: string; expectedDocumentHash?: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Decision adoption')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const decision = store.decisions.adopt(actor, input)
  await persistStore(scope, workspaceId, store)
  return decision
}

export async function declineInstitutionalDecisionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    decisionId: string
    declinedDecisionId: string
    at: string
    reason: string
    futureReviewContext: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Decision decline')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const decision = store.decisions.decline(actor, input)
  await persistStore(scope, workspaceId, store)
  return decision
}

export async function deferInstitutionalDecisionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { decisionId: string; at: string; reason: string; reviewDueAt: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Decision deferral')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const decision = store.decisions.defer(actor, input)
  await persistStore(scope, workspaceId, store)
  return decision
}

export async function challengeInstitutionalDecisionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { decisionId: string; at: string; commentary: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Decision challenge')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const decision = store.decisions.dispute(actor, input)
  await persistStore(scope, workspaceId, store)
  return decision
}

export async function openAccountabilityChainForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Record<string, unknown>,
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Accountability chain')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain = store.accountability.open(actor, {
    ...(input as object),
    institutionId: fictionalInstitutionId(workspaceId),
    ...F,
  } as never)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function recordAccountabilityCommitmentForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    chainId: string
    commitmentId: string
    resourceRef: string
    ceilingCad: number
    at: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Accountability commitment')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain = store.accountability.recordCommitment(actor, input)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function recordAccountabilitySpendForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { chainId: string; sourceId: string; amountCad?: number | null; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Accountability spend')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain = store.accountability.recordSpend(actor, input)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function recordAccountabilityDeliverableForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    chainId: string
    deliverableId: string
    received: boolean
    accepted: boolean
    at: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Accountability deliverable')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain = store.accountability.recordDeliverable(actor, input)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function closeoutAccountabilityChainForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    chainId: string
    resolution: string
    closeoutEvidence: string
    at: string
    resourceId: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Accountability closeout')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain = store.accountability.closeout(actor, input)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function recordAccountabilityMeasureForScope(
  scope: SageActorScope,
  workspaceId: string,
  input:
    | { kind: 'expected'; chainId: string; expected: number; unit: string; measurementWindow: string; at: string }
    | {
        kind: 'observed'
        chainId: string
        observedMeasureRef: string
        sourceId: string
        value?: number | null
        unit: string
        at: string
      },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Accountability measure')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain =
    input.kind === 'expected'
      ? store.accountability.recordExpectedMeasure(actor, input)
      : store.accountability.recordObservedMeasure(actor, input)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function openClearQuestionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Record<string, unknown>,
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertClearCanon(input, 'CLEAR question')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const question = store.clear.openQuestion(actor, {
    ...(input as object),
    institutionId: fictionalInstitutionId(workspaceId),
    ...F,
  } as never)
  await persistStore(scope, workspaceId, store)
  return question
}

export async function recordClearPillarFindingForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Record<string, unknown>,
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertClearCanon(input, 'CLEAR pillar finding')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const question = store.clear.recordPillarFinding(actor, input as never)
  await persistStore(scope, workspaceId, store)
  return question
}

export async function escalateClearTierForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { questionId: string; nextTier: 1 | 2 | 3 | 4; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertClearCanon(input, 'CLEAR tier escalation')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const question = store.clear.escalateTier(actor, input)
  await persistStore(scope, workspaceId, store)
  return question
}

export async function recordClearPackageElementForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { questionId: string; element: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertClearCanon(input, 'CLEAR package element')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const question = store.clear.recordPackageElement(actor, input.questionId, input.element)
  await persistStore(scope, workspaceId, store)
  return question
}

export async function finalizeClearPackageForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { questionId: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertClearCanon(input, 'CLEAR package finalization')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const question = store.clear.finalizePackage(actor, input.questionId)
  await persistStore(scope, workspaceId, store)
  return question
}

export async function applyInstitutionConfigurationForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    configurationId: string
    institutionType: string
    profileFamily: 'civic_services_office' | 'regulator'
    organizationBoundary: string
    effectiveAt: string
    defaultClearTier: 1 | 2 | 3 | 4
    privacySensitivity: string
    officialLanguageRequirements: 'en-CA' | 'fr-CA' | 'en-CA_and_fr-CA'
    retainAdoptedRecordsDays: number
    retainWorkingNotesDays: number
    appliedAt: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Institution configuration')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const configuration = store.configuration.apply(
    actor,
    {
      configurationId: input.configurationId,
      institutionId: fictionalInstitutionId(workspaceId),
      institutionType: input.institutionType as never,
      profileFamily: input.profileFamily,
      organizationBoundary: input.organizationBoundary,
      effectiveAt: input.effectiveAt,
      riskProfile: {
        defaultClearTier: input.defaultClearTier,
        privacySensitivity: input.privacySensitivity,
      },
      officialLanguageRequirements: input.officialLanguageRequirements,
      functionMappings: [
        {
          functionId: 'operator',
          positionId: actor.institutionPositionId,
          permittedActions: ['approve', 'adopt', 'ratify'],
        },
      ],
      retentionRules: {
        retainAdoptedRecordsDays: input.retainAdoptedRecordsDays,
        retainWorkingNotesDays: input.retainWorkingNotesDays,
      },
      sourceAdapters: [{ adapterKind: 'manual_source_register', copyByDefault: false }],
      approvalActorId: actor.principalId,
      ...F,
    },
    input.appliedAt,
  )
  await persistStore(scope, workspaceId, store)
  return configuration
}

export async function revertInstitutionConfigurationForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { configurationId: string; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Institution configuration revert')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const configuration = store.configuration.revert(actor, {
    institutionId: fictionalInstitutionId(workspaceId),
    configurationId: input.configurationId,
    at: input.at,
  })
  await persistStore(scope, workspaceId, store)
  return configuration
}

export async function recordExitConsentForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { consentedAt: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  const store = await loadStore(scope, workspaceId)
  sessionActor(scope, store, workspaceId)
  const consent = store.exportExit.recordConsent({
    institutionId: fictionalInstitutionId(workspaceId),
    workspaceId: fictionalWorkspaceKey(workspaceId),
    consentedAt: input.consentedAt,
  })
  await persistStore(scope, workspaceId, store)
  return consent
}

export async function withdrawExitConsentForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    withdrawnAt: string
    holdId: string
    packageId: string
    contentVersion: string
    generatedAt: string
    auditCorrelationId: string
    sourceIds: readonly string[]
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Consent withdrawal')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const institutionId = fictionalInstitutionId(workspaceId)
  const result = store.exportExit.withdrawConsent(actor, {
    institutionId,
    workspaceId: fictionalWorkspaceKey(workspaceId),
    withdrawnAt: input.withdrawnAt,
    holdId: input.holdId,
    package: {
      packageId: input.packageId,
      tenantId: institutionId,
      workspaceId: fictionalWorkspaceKey(workspaceId),
      contentVersion: input.contentVersion,
      generatedAt: input.generatedAt,
      auditCorrelationId: input.auditCorrelationId,
      sourceIds: input.sourceIds,
      ...F,
    },
    adoptedDecisions: store.decisions.list(institutionId).filter((decision) => decision.disposition === 'adopted'),
  })
  await persistStore(scope, workspaceId, store)
  return result
}

export async function materializeExitPackageForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    packageId: string
    contentVersion: string
    generatedAt: string
    auditCorrelationId: string
    sourceIds: readonly string[]
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Exit package')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const institutionId = fictionalInstitutionId(workspaceId)
  const artifact = store.exportExit.materialize(
    actor,
    {
      packageId: input.packageId,
      tenantId: institutionId,
      workspaceId: fictionalWorkspaceKey(workspaceId),
      contentVersion: input.contentVersion,
      generatedAt: input.generatedAt,
      auditCorrelationId: input.auditCorrelationId,
      sourceIds: input.sourceIds,
      ...F,
    },
    store.decisions.list(institutionId).filter((decision) => decision.disposition === 'adopted'),
  )
  await persistStore(scope, workspaceId, store)
  return artifact
}

export async function mintInstitutionalMandateForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: Omit<SageMandateMintRequest, 'institutionId' | 'fictional' | 'fictionalLabel'> & {
    principalId: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Mandate mint')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const mandate = store.authority.mintMandate(actor, {
    ...input,
    institutionId: fictionalInstitutionId(workspaceId),
    mandateKind: input.mandateKind ?? 'ordinary',
  })
  await persistStore(scope, workspaceId, store)
  return mandate
}

export async function evaluateHistoricalMandateForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { mandateId: string; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Historical mandate evaluation')
  const store = await loadStore(scope, workspaceId)
  sessionActor(scope, store, workspaceId)
  const evaluation = store.authority.evaluateHistoricalMandate(input.mandateId, input.at)
  const mandate = store.authority.getMandate(input.mandateId)
  if (mandate.institutionId !== fictionalInstitutionId(workspaceId)) {
    throw new SageServiceError('NOT_FOUND', 'Mandate not found')
  }
  return evaluation
}

export async function verifyInstitutionalSourcePinForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { sourceId: string; expectedVersion: string; expectedDigest?: string | null },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Source pin verification')
  const store = await loadStore(scope, workspaceId)
  sessionActor(scope, store, workspaceId)
  const result = store.sources.verifyPin({
    institutionId: fictionalInstitutionId(workspaceId),
    sourceId: input.sourceId,
    expectedVersion: input.expectedVersion,
    expectedDigest: input.expectedDigest,
  })
  await persistStore(scope, workspaceId, store)
  return result
}

export async function supersedeInterpretiveClaimForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { claimId: string; successorClaimId: string; resourceId: string; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Interpretive supersession')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const claim = store.interpretations.supersede({ actor, ...input })
  await persistStore(scope, workspaceId, store)
  return claim
}

export async function proposeInstitutionalDecisionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { decisionId: string; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Decision proposal')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const decision = store.decisions.propose(actor, input.decisionId, input.at)
  await persistStore(scope, workspaceId, store)
  return decision
}

export async function reviewInstitutionalDecisionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { decisionId: string; at: string; commentary: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Decision review')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const decision = store.decisions.review(actor, input)
  await persistStore(scope, workspaceId, store)
  return decision
}

export async function supersedeInstitutionalDecisionForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { decisionId: string; successorDecisionId: string; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Decision supersession')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const decision = store.decisions.supersede(actor, input)
  await persistStore(scope, workspaceId, store)
  return decision
}

export async function attachAccountabilityInterpretationForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { chainId: string; claimId: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Accountability interpretation')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain = store.accountability.attachInterpretation(actor, input)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function markAccountabilityStaleEvidenceForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { chainId: string; sourceId: string; ownerRequestId: string; at: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Stale accountability evidence')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain = store.accountability.markStaleEvidence(actor, input)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function setAccountabilityReviewForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { chainId: string; reviewDueAt: string; nextDecisionOwner: string; nextDecisionId?: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Accountability review')
  const store = await loadStore(scope, workspaceId)
  const actor = sessionActor(scope, store, workspaceId)
  const chain = store.accountability.setReview(actor, input)
  await persistStore(scope, workspaceId, store)
  return chain
}

export async function getAccountabilityExecutiveBriefForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { chainId: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Executive brief')
  const store = await loadStore(scope, workspaceId)
  sessionActor(scope, store, workspaceId)
  return store.accountability.executiveBrief(fictionalInstitutionId(workspaceId), input.chainId)
}

export async function grantExitRecipientForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: {
    grantId: string
    recipientId: string
    grantedAt: string
    expiresAt: string
    purpose: string
  },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Recipient grant')
  const store = await loadStore(scope, workspaceId)
  sessionActor(scope, store, workspaceId)
  const grant = store.exportExit.grantRecipient({
    ...input,
    institutionId: fictionalInstitutionId(workspaceId),
    workspaceId: fictionalWorkspaceKey(workspaceId),
  })
  await persistStore(scope, workspaceId, store)
  return grant
}

export async function revokeExitRecipientGrantForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { grantId: string; revokedAt: string },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Recipient grant revocation')
  const store = await loadStore(scope, workspaceId)
  sessionActor(scope, store, workspaceId)
  const existing = store.exportExit.snapshot().grants.find((grant) => grant.grantId === input.grantId)
  if (!existing || existing.institutionId !== fictionalInstitutionId(workspaceId)) {
    throw new SageServiceError('NOT_FOUND', 'Recipient grant not found')
  }
  const grant = store.exportExit.revokeGrant(input.grantId, input.revokedAt)
  await persistStore(scope, workspaceId, store)
  return grant
}

export async function restrictExitSourceForScope(
  scope: SageActorScope,
  workspaceId: string,
  input: { sourceId: string; status: 'revoked' | 'restricted' },
) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  assertNoClearScore(input, 'Source restriction')
  const store = await loadStore(scope, workspaceId)
  sessionActor(scope, store, workspaceId)
  const lookup = store.sources.lookup(fictionalInstitutionId(workspaceId), input.sourceId)
  if (lookup.status === 'missing') {
    throw new SageServiceError('NOT_FOUND', 'Source not found')
  }
  store.exportExit.restrictSource(input.sourceId, input.status)
  await persistStore(scope, workspaceId, store)
  return { sourceId: input.sourceId, status: input.status }
}

export async function getCanonicalMethodForScope(scope: SageActorScope, workspaceId: string) {
  const workspace = await requireWorkspace(scope, workspaceId)
  if (!workspace) return null
  const method = canonicalMethodContract()
  assertClearCanon(method, 'Canonical method')
  return {
    ...method,
    digest: canonicalMethodDigest(),
    clearAddsScore: false as const,
  }
}
