/**
 * Platform Admin — SAGE K1–K8 request schemas.
 *
 * Bodies are `.strict()`. orgId, actorId, authenticationType, and actorKind
 * are rejected if supplied by the browser.
 */
import { z } from 'zod'
import {
  SAGE_ASSERTION_KINDS,
  SAGE_AUTHORITY_CLASSES,
  SAGE_CLEAR_CONFIDENCE_LEVELS,
  SAGE_CLEAR_PILLARS,
  SAGE_CLEAR_RUBRIC_DIMENSIONS,
  SAGE_CLEAR_TIERS,
  SAGE_CONSEQUENTIAL_ACTIONS,
  SAGE_INSTITUTIONAL_ACTOR_KINDS,
  SAGE_ISSUER_VERIFICATION_STATES,
  SAGE_K6_PROFILE_FAMILIES,
  SAGE_MANDATE_KINDS,
  SAGE_OFFICIAL_LANGUAGE_MODES,
} from '@nzila/sage-core'

const SynId = z.string().min(5).max(200).regex(/^SYN-/)

export const RegisterInstitutionalActorRequest = z
  .object({
    institutionPositionId: SynId,
    applicationRoles: z.array(z.string().min(1).max(80)).max(20).optional(),
    actorKind: z.enum(SAGE_INSTITUTIONAL_ACTOR_KINDS).optional(),
  })
  .strict()

export const RegisterDistinctInstitutionalActorRequest = z
  .object({
    principalId: SynId,
    institutionPositionId: SynId,
    actorKind: z.enum(SAGE_INSTITUTIONAL_ACTOR_KINDS),
    applicationRoles: z.array(z.string().min(1).max(80)).max(20).optional(),
  })
  .strict()

const MandateInstrumentFields = {
  id: SynId,
  mandateInstrumentRef: SynId,
  instrumentVersion: z.string().min(1).max(80),
  institutionPositionId: SynId,
  principalId: SynId.optional(),
  permittedActionSet: z.array(z.string().min(1).max(80)).min(1).max(40),
  resourceScope: z.array(SynId).min(1).max(40),
  effectiveAt: z.string().min(1).max(64),
  expiresAt: z.string().min(1).max(64),
  issuer: z.string().min(1).max(200),
  issuerVerification: z.enum(SAGE_ISSUER_VERIFICATION_STATES),
  attestedAt: z.string().min(1).max(64),
  adoptionBasis: z.string().min(1).max(500),
}

export const SeedMandateRequest = z
  .object({
    ...MandateInstrumentFields,
    mandateKind: z.enum(SAGE_MANDATE_KINDS).optional(),
  })
  .strict()

export const ActingMandateRequest = z
  .object({
    ...MandateInstrumentFields,
    principalId: SynId,
    predecessorMandateId: SynId,
    mandateKind: z.literal('acting').optional(),
  })
  .strict()

export const SuccessionMandateRequest = z
  .object({
    ...MandateInstrumentFields,
    principalId: SynId,
    predecessorMandateId: SynId,
    mandateKind: z.literal('succession').optional(),
  })
  .strict()

export const AssertMandateRequest = z
  .object({
    action: z.string().min(1).max(80),
    resourceId: SynId,
    commitAt: z.string().min(1).max(64),
  })
  .strict()

export const RevokeMandateRequest = z
  .object({
    mandateId: SynId,
    revokedAt: z.string().min(1).max(64),
  })
  .strict()

export const RegisterInstitutionalSourceRequest = z
  .object({
    sourceId: SynId,
    sourceLocator: z.string().min(1).max(500),
    systemOfRecord: z.string().min(1).max(200),
    sourceOwner: SynId,
    authorityClass: z.enum(SAGE_AUTHORITY_CLASSES),
    sourceVersion: z.string().min(1).max(80),
    occurredAt: z.string().min(1).max(64),
    capturedAt: z.string().min(1).max(64),
    accessBasis: z.string().min(1).max(200),
    sensitivity: z.string().min(1).max(80),
    userProvidedLabel: z.string().max(200).optional(),
    statement: z.string().max(4000).optional(),
    copyMade: z.boolean().optional(),
    content: z.string().max(20000).optional(),
    claimKey: z.string().min(1).max(200).optional(),
  })
  .strict()

export const RecordMissingSourceRequest = z
  .object({
    sourceId: SynId,
    capturedAt: z.string().min(1).max(64),
  })
  .strict()

export const AttestInstitutionalSourceRequest = z
  .object({
    sourceId: SynId,
    resourceId: SynId,
    authorityInstrumentRef: SynId,
    attestedAt: z.string().min(1).max(64),
    expectedOwner: SynId,
    expectedVersion: z.string().min(1).max(80),
    expectedOccurredAt: z.string().min(1).max(64),
  })
  .strict()

export const TransferSourceCustodyRequest = z
  .object({
    sourceId: SynId,
    resourceId: SynId,
    successorInstrumentRef: SynId,
    newOwner: SynId,
    at: z.string().min(1).max(64),
  })
  .strict()

export const DraftInterpretiveClaimRequest = z
  .object({
    questionId: SynId,
    claimId: SynId,
    sourceIds: z.array(SynId).min(1).max(40),
    assertionKind: z.enum(SAGE_ASSERTION_KINDS),
    confidence: z.string().min(1).max(80),
    statement: z.string().min(1).max(4000),
    uncertainty: z.string().max(2000).optional(),
    draftedAt: z.string().min(1).max(64),
  })
  .strict()

export const AdoptInterpretiveClaimRequest = z
  .object({
    claimId: SynId,
    adoptedClaimId: SynId,
    resourceId: SynId,
    decisionRecordId: SynId,
    at: z.string().min(1).max(64),
  })
  .strict()

export const ChallengeInterpretiveClaimRequest = z
  .object({
    claimId: SynId,
    counterClaimId: SynId,
    commentary: z.string().min(1).max(2000),
    at: z.string().min(1).max(64),
  })
  .strict()

export const MarkUnresolvedClaimRequest = z
  .object({
    claimId: SynId,
    uncertainty: z.string().min(1).max(2000),
    at: z.string().min(1).max(64),
  })
  .strict()

export const DraftInstitutionalDecisionRequest = z
  .object({
    decisionId: SynId,
    resourceId: SynId,
    title: z.string().min(1).max(300),
    body: z.string().min(1).max(8000),
    documentVersion: z.string().min(1).max(80),
    draftedAt: z.string().min(1).max(64),
    draftedByPrincipalId: SynId.optional(),
  })
  .strict()

export const AdoptInstitutionalDecisionRequest = z
  .object({
    decisionId: SynId,
    adoptedDecisionId: SynId,
    at: z.string().min(1).max(64),
    expectedDocumentHash: z.string().max(128).optional(),
  })
  .strict()

export const DeclineInstitutionalDecisionRequest = z
  .object({
    decisionId: SynId,
    declinedDecisionId: SynId,
    at: z.string().min(1).max(64),
    reason: z.string().min(1).max(2000),
    futureReviewContext: z.string().min(1).max(2000),
  })
  .strict()

export const DeferInstitutionalDecisionRequest = z
  .object({
    decisionId: SynId,
    at: z.string().min(1).max(64),
    reason: z.string().min(1).max(2000),
    reviewDueAt: z.string().min(1).max(64),
  })
  .strict()

export const ChallengeInstitutionalDecisionRequest = z
  .object({
    decisionId: SynId,
    at: z.string().min(1).max(64),
    commentary: z.string().min(1).max(2000),
  })
  .strict()

export const OpenAccountabilityChainRequest = z
  .object({
    chainId: SynId,
    institutionalObjectiveId: SynId,
    mandateRef: SynId,
    interventionId: SynId,
    authorizationRef: SynId,
    ownerId: SynId,
    resourceId: SynId,
    openedAt: z.string().min(1).max(64),
  })
  .strict()

export const RecordAccountabilityCommitmentRequest = z
  .object({
    chainId: SynId,
    commitmentId: SynId,
    resourceRef: SynId,
    ceilingCad: z.number().nonnegative(),
    at: z.string().min(1).max(64),
  })
  .strict()

export const RecordAccountabilitySpendRequest = z
  .object({
    chainId: SynId,
    sourceId: SynId,
    amountCad: z.number().nonnegative().nullable().optional(),
    at: z.string().min(1).max(64),
  })
  .strict()

export const RecordAccountabilityDeliverableRequest = z
  .object({
    chainId: SynId,
    deliverableId: SynId,
    received: z.boolean(),
    accepted: z.boolean(),
    at: z.string().min(1).max(64),
  })
  .strict()

export const CloseoutAccountabilityChainRequest = z
  .object({
    chainId: SynId,
    resolution: z.string().min(1).max(2000),
    closeoutEvidence: z.string().min(1).max(4000),
    at: z.string().min(1).max(64),
    resourceId: SynId,
  })
  .strict()

export const RecordAccountabilityMeasureRequest = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('expected'),
        chainId: SynId,
        expected: z.number(),
        unit: z.string().min(1).max(80),
        measurementWindow: z.string().min(1).max(80),
        at: z.string().min(1).max(64),
      })
      .strict(),
    z
      .object({
        kind: z.literal('observed'),
        chainId: SynId,
        observedMeasureRef: SynId,
        sourceId: SynId,
        value: z.number().nullable().optional(),
        unit: z.string().min(1).max(80),
        at: z.string().min(1).max(64),
      })
      .strict(),
  ])

export const OpenClearQuestionRequest = z
  .object({
    questionId: SynId,
    institutionalQuestion: z.string().min(1).max(2000),
    accountableOwnerId: SynId,
    tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    createdAt: z.string().min(1).max(64),
    scopeAndExclusions: z.string().max(2000).optional(),
  })
  .strict()

export const EscalateClearTierRequest = z
  .object({
    questionId: SynId,
    nextTier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    at: z.string().min(1).max(64),
  })
  .strict()

export const RecordClearPackageElementRequest = z
  .object({
    questionId: SynId,
    element: z.string().min(1).max(200),
  })
  .strict()

export const FinalizeClearPackageRequest = z
  .object({
    questionId: SynId,
  })
  .strict()

export const RecordClearPillarFindingRequest = z
  .object({
    questionId: SynId,
    pillar: z.enum(SAGE_CLEAR_PILLARS),
    statement: z.string().min(1).max(4000),
    confidence: z.enum(SAGE_CLEAR_CONFIDENCE_LEVELS),
    rubric: z
      .array(
        z
          .object({
            dimension: z.enum(SAGE_CLEAR_RUBRIC_DIMENSIONS),
            note: z.string().min(1).max(500),
          })
          .strict(),
      )
      .min(1)
      .max(7),
    uncertainty: z.string().min(1).max(2000),
  })
  .strict()

export const ApplyInstitutionConfigurationRequest = z
  .object({
    configurationId: SynId,
    institutionType: z.string().min(1).max(80),
    profileFamily: z.enum(SAGE_K6_PROFILE_FAMILIES),
    organizationBoundary: z.string().min(1).max(300),
    effectiveAt: z.string().min(1).max(64),
    defaultClearTier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    privacySensitivity: z.string().min(1).max(80),
    officialLanguageRequirements: z.enum(SAGE_OFFICIAL_LANGUAGE_MODES),
    retainAdoptedRecordsDays: z.number().int().positive(),
    retainWorkingNotesDays: z.number().int().positive(),
    appliedAt: z.string().min(1).max(64),
  })
  .strict()

export const RevertInstitutionConfigurationRequest = z
  .object({
    configurationId: SynId,
    at: z.string().min(1).max(64),
  })
  .strict()

export const RecordExitConsentRequest = z
  .object({
    consentedAt: z.string().min(1).max(64),
  })
  .strict()

export const MaterializeExitPackageRequest = z
  .object({
    packageId: SynId,
    contentVersion: z.string().min(1).max(80),
    generatedAt: z.string().min(1).max(64),
    auditCorrelationId: SynId,
    sourceIds: z.array(SynId).max(100),
  })
  .strict()

export const WithdrawExitConsentRequest = z
  .object({
    withdrawnAt: z.string().min(1).max(64),
    holdId: SynId,
    packageId: SynId,
    contentVersion: z.string().min(1).max(80),
    generatedAt: z.string().min(1).max(64),
    auditCorrelationId: SynId,
    sourceIds: z.array(SynId).max(100),
  })
  .strict()

export const MintMandateRequest = z
  .object({
    ...MandateInstrumentFields,
    principalId: SynId,
    mandateKind: z.enum(SAGE_MANDATE_KINDS).optional(),
  })
  .strict()

export const EvaluateHistoricalMandateRequest = z
  .object({
    mandateId: SynId,
    at: z.string().min(1).max(64),
  })
  .strict()

export const VerifySourcePinRequest = z
  .object({
    sourceId: SynId,
    expectedVersion: z.string().min(1).max(80),
    expectedDigest: z.string().min(1).max(128).nullable().optional(),
  })
  .strict()

export const SupersedeInterpretiveClaimRequest = z
  .object({
    claimId: SynId,
    successorClaimId: SynId,
    resourceId: SynId,
    at: z.string().min(1).max(64),
  })
  .strict()

export const ProposeInstitutionalDecisionRequest = z
  .object({
    decisionId: SynId,
    at: z.string().min(1).max(64),
  })
  .strict()

export const ReviewInstitutionalDecisionRequest = z
  .object({
    decisionId: SynId,
    at: z.string().min(1).max(64),
    commentary: z.string().min(1).max(2000),
  })
  .strict()

export const SupersedeInstitutionalDecisionRequest = z
  .object({
    decisionId: SynId,
    successorDecisionId: SynId,
    at: z.string().min(1).max(64),
  })
  .strict()

export const AttachAccountabilityInterpretationRequest = z
  .object({
    chainId: SynId,
    claimId: SynId,
  })
  .strict()

export const MarkStaleAccountabilityEvidenceRequest = z
  .object({
    chainId: SynId,
    sourceId: SynId,
    ownerRequestId: SynId,
    at: z.string().min(1).max(64),
  })
  .strict()

export const SetAccountabilityReviewRequest = z
  .object({
    chainId: SynId,
    reviewDueAt: z.string().min(1).max(64),
    nextDecisionOwner: SynId,
    nextDecisionId: SynId.optional(),
  })
  .strict()

export const ExecutiveBriefRequest = z
  .object({
    chainId: SynId,
  })
  .strict()

export const GrantRecipientRequest = z
  .object({
    grantId: SynId,
    recipientId: SynId,
    grantedAt: z.string().min(1).max(64),
    expiresAt: z.string().min(1).max(64),
    purpose: z.string().min(1).max(500),
  })
  .strict()

export const RevokeRecipientGrantRequest = z
  .object({
    grantId: SynId,
    revokedAt: z.string().min(1).max(64),
  })
  .strict()

export const RestrictExitSourceRequest = z
  .object({
    sourceId: SynId,
    status: z.enum(['revoked', 'restricted']),
  })
  .strict()

export const SAGE_INSTITUTIONAL_ACTIONS = SAGE_CONSEQUENTIAL_ACTIONS
export const SAGE_INSTITUTIONAL_TIERS = SAGE_CLEAR_TIERS
