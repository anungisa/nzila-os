// ─── @nzila/sage-core — K7 ExportAndExit ────────────────────────────────────
// Signed institutional exit manifest. Consent, access, legal hold, and
// revocation are rechecked immediately before materialization and access.
// Tenant can end service without vendor dependency. Fictional only.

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
import type { SageSourceAttestation, SageSourceAttestationService } from './source-attestation'
import type { SageInstitutionalDecisionRecord } from './decision-adoption'

export type SageRecipientGrant = {
  grantId: string
  recipientId: string
  institutionId: string
  workspaceId: string
  grantedAt: string
  expiresAt: string
  revokedAt: string | null
  purpose: string
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageConsentState = {
  institutionId: string
  workspaceId: string
  consented: boolean
  withdrawnAt: string | null
  collectionStopped: boolean
  processingRestricted: boolean
}

export type SageSourceReferenceManifestItem = {
  sourceId: string
  sourceLocator: string
  sourceVersion: string
  contentDigest: string | null
  copyMade: boolean
  availabilityStatus: string
  redacted: boolean
}

export type SageRedactionManifestItem = {
  resourceId: string
  reason: string
}

export type SageExportExitManifest = {
  tenantId: string
  workspaceId: string
  contentVersion: string
  sourceReferenceManifest: readonly SageSourceReferenceManifestItem[]
  adoptionEvents: readonly {
    decisionId: string
    disposition: string
    documentHash: string
    mandateId: string | null
  }[]
  redactionManifest: readonly SageRedactionManifestItem[]
  recipientGrant: SageRecipientGrant | null
  retentionHoldState: {
    activeHoldIds: readonly string[]
    destructionBlocked: boolean
  }
  packageDigest: string
  generatedAt: string
  auditCorrelationId: string
  signed: true
  signatureKind: 'digest'
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageCustomerReadableExitPackage = {
  manifest: SageExportExitManifest
  readableSummaryEnCa: string
  readableSummaryFrCa: string
  adoptedRecords: readonly {
    decisionId: string
    title: string
    documentVersion: string
    documentHash: string
  }[]
  sourceReferences: readonly SageSourceReferenceManifestItem[]
  vendorRuntimeRequired: false
  institutionMayRetainWithoutVendor: true
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageMaterializeExitInput = {
  packageId: string
  tenantId: string
  workspaceId: string
  contentVersion: string
  generatedAt: string
  auditCorrelationId: string
  recipientGrantId?: string | null
  sourceIds: readonly string[]
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

type StoredPackage = {
  packageId: string
  artifact: SageCustomerReadableExitPackage
  adoptedDecisions: readonly SageInstitutionalDecisionRecord[]
  sourceIds: readonly string[]
  approvedAt: string
  approvedBy: string
}

export type SageExportAndExitSnapshot = {
  grants: SageRecipientGrant[]
  consents: SageConsentState[]
  packages: StoredPackage[]
  sourceRestrictions: Array<[string, 'revoked' | 'restricted']>
}

export class SageExportAndExitService {
  private readonly grants = new Map<string, SageRecipientGrant>()
  private readonly consents = new Map<string, SageConsentState>()
  private readonly packages = new Map<string, StoredPackage>()
  private readonly sourceRestrictions = new Map<string, 'revoked' | 'restricted'>()

  constructor(
    private readonly authority: SageInstitutionalAuthorityService,
    private readonly sources: SageSourceAttestationService,
    private readonly holds?: SageInstitutionalLegalHoldRegistry,
  ) {}

  recordConsent(input: {
    institutionId: string
    workspaceId: string
    consentedAt: string
  }): SageConsentState {
    parseUtcTimestamp(input.consentedAt, 'consentedAt')
    const key = consentKey(input.institutionId, input.workspaceId)
    const state: SageConsentState = {
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      workspaceId: requireFictionalId(input.workspaceId, 'workspaceId'),
      consented: true,
      withdrawnAt: null,
      collectionStopped: false,
      processingRestricted: false,
    }
    this.consents.set(key, state)
    return cloneJson(state)
  }

  grantRecipient(input: Omit<SageRecipientGrant, 'revokedAt' | 'fictional' | 'fictionalLabel'>): SageRecipientGrant {
    parseUtcTimestamp(input.grantedAt, 'grantedAt')
    parseUtcTimestamp(input.expiresAt, 'expiresAt')
    const grant: SageRecipientGrant = {
      grantId: requireFictionalId(input.grantId, 'grantId'),
      recipientId: requireFictionalId(input.recipientId, 'recipientId'),
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      workspaceId: requireFictionalId(input.workspaceId, 'workspaceId'),
      grantedAt: input.grantedAt,
      expiresAt: input.expiresAt,
      revokedAt: null,
      purpose: requireText(input.purpose, 'purpose'),
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    if (this.grants.has(grant.grantId)) invalidInput('Recipient grant identifier already exists')
    this.grants.set(grant.grantId, grant)
    return cloneJson(grant)
  }

  revokeGrant(grantId: string, revokedAt: string): SageRecipientGrant {
    const grant = this.grants.get(requireFictionalId(grantId, 'grantId'))
    if (!grant) notFound('Recipient grant')
    parseUtcTimestamp(revokedAt, 'revokedAt')
    grant.revokedAt = revokedAt
    return cloneJson(grant)
  }

  restrictSource(sourceId: string, status: 'revoked' | 'restricted'): void {
    this.sourceRestrictions.set(requireFictionalId(sourceId, 'sourceId'), status)
  }

  /**
   * A14: consent withdrawal stops collection, restricts processing, applies
   * holds, and produces an authorized exit package when a mandated actor requests it.
   */
  withdrawConsent(
    actor: SageInstitutionalActor,
    input: {
      institutionId: string
      workspaceId: string
      withdrawnAt: string
      holdId: string
      package: SageMaterializeExitInput
      adoptedDecisions: readonly SageInstitutionalDecisionRecord[]
    },
  ): { consent: SageConsentState; exitPackage: SageCustomerReadableExitPackage } {
    if (actor.institutionId !== input.institutionId) {
      orgBoundary('Cross-institution consent withdrawal refused')
    }
    parseUtcTimestamp(input.withdrawnAt, 'withdrawnAt')
    const key = consentKey(input.institutionId, input.workspaceId)
    const existing = this.consents.get(key)
    if (!existing?.consented) deny('No active consent to withdraw')
    existing.consented = false
    existing.withdrawnAt = input.withdrawnAt
    existing.collectionStopped = true
    existing.processingRestricted = true
    this.holds?.place({
      id: input.holdId,
      institutionId: input.institutionId,
      recordKind: 'export_package',
      recordId: input.package.packageId,
      reason: 'Consent withdrawn; records held for authorized exit',
      placedBy: actor.principalId,
      placedAt: input.withdrawnAt,
    })
    const exitPackage = this.materialize(actor, input.package, input.adoptedDecisions, {
      allowWithdrawnConsentForExit: true,
    })
    return { consent: cloneJson(existing), exitPackage }
  }

  materialize(
    actor: SageInstitutionalActor,
    input: SageMaterializeExitInput,
    adoptedDecisions: readonly SageInstitutionalDecisionRecord[],
    options?: { allowWithdrawnConsentForExit?: boolean },
  ): SageCustomerReadableExitPackage {
    assertFictionalMark(input)
    assertNoClearScore(input, 'Exit package')
    this.recheckImmediatelyBefore('materialization', actor, input, options)
    const artifact = this.buildPackage(input, adoptedDecisions)
    this.packages.set(input.packageId, {
      packageId: input.packageId,
      artifact,
      adoptedDecisions: cloneJson(adoptedDecisions),
      sourceIds: [...input.sourceIds],
      approvedAt: input.generatedAt,
      approvedBy: actor.principalId,
    })
    return cloneJson(artifact)
  }

  access(
    actor: SageInstitutionalActor,
    input: {
      packageId: string
      tenantId: string
      workspaceId: string
      accessedAt: string
      recipientGrantId?: string | null
    },
  ): SageCustomerReadableExitPackage {
    const stored = this.packages.get(requireFictionalId(input.packageId, 'packageId'))
    if (!stored) notFound('Exit package')
    this.recheckImmediatelyBefore(
      'access',
      actor,
      {
        packageId: input.packageId,
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        contentVersion: stored.artifact.manifest.contentVersion,
        generatedAt: input.accessedAt,
        auditCorrelationId: stored.artifact.manifest.auditCorrelationId,
        recipientGrantId: input.recipientGrantId,
        sourceIds: stored.sourceIds,
        fictional: true,
        fictionalLabel: SAGE_FICTIONAL_LABEL,
      },
      { allowWithdrawnConsentForExit: true },
    )
    const live = this.buildPackage(
      {
        packageId: input.packageId,
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        contentVersion: stored.artifact.manifest.contentVersion,
        generatedAt: input.accessedAt,
        auditCorrelationId: stored.artifact.manifest.auditCorrelationId,
        recipientGrantId: input.recipientGrantId,
        sourceIds: stored.sourceIds,
        fictional: true,
        fictionalLabel: SAGE_FICTIONAL_LABEL,
      },
      stored.adoptedDecisions,
    )
    return cloneJson(live)
  }

  endService(
    actor: SageInstitutionalActor,
    input: SageMaterializeExitInput,
    adoptedDecisions: readonly SageInstitutionalDecisionRecord[],
  ): SageCustomerReadableExitPackage {
    const artifact = this.materialize(actor, input, adoptedDecisions, {
      allowWithdrawnConsentForExit: true,
    })
    if (artifact.vendorRuntimeRequired !== false || artifact.institutionMayRetainWithoutVendor !== true) {
      deny('Exit package must be retainable without vendor dependency')
    }
    return artifact
  }

  getConsent(institutionId: string, workspaceId: string): SageConsentState | null {
    const state = this.consents.get(consentKey(institutionId, workspaceId))
    return state ? cloneJson(state) : null
  }

  listPackages(institutionId: string): SageCustomerReadableExitPackage[] {
    return [...this.packages.values()]
      .filter((stored) => stored.artifact.manifest.tenantId === institutionId)
      .map((stored) => cloneJson(stored.artifact))
  }

  snapshot(): SageExportAndExitSnapshot {
    return {
      grants: [...this.grants.values()].map(cloneJson),
      consents: [...this.consents.values()].map(cloneJson),
      packages: [...this.packages.values()].map(cloneJson),
      sourceRestrictions: [...this.sourceRestrictions.entries()],
    }
  }

  restore(snapshot: SageExportAndExitSnapshot): void {
    this.grants.clear()
    this.consents.clear()
    this.packages.clear()
    this.sourceRestrictions.clear()
    for (const grant of snapshot.grants) this.grants.set(grant.grantId, cloneJson(grant))
    for (const consent of snapshot.consents) {
      this.consents.set(consentKey(consent.institutionId, consent.workspaceId), cloneJson(consent))
    }
    for (const stored of snapshot.packages) this.packages.set(stored.packageId, cloneJson(stored))
    for (const [sourceId, status] of snapshot.sourceRestrictions) {
      this.sourceRestrictions.set(sourceId, status)
    }
  }

  private recheckImmediatelyBefore(
    phase: 'materialization' | 'access',
    actor: SageInstitutionalActor,
    input: SageMaterializeExitInput,
    options?: { allowWithdrawnConsentForExit?: boolean },
  ): void {
    parseUtcTimestamp(input.generatedAt, 'generatedAt')
    if (actor.institutionId !== input.tenantId) {
      orgBoundary(`Cross-tenant export ${phase} refused`)
    }
    const consent = this.consents.get(consentKey(input.tenantId, input.workspaceId))
    if (!consent) deny(`Consent missing at ${phase}`)
    if (!consent.consented && !options?.allowWithdrawnConsentForExit) {
      deny(`Consent withdrawn; collection and ordinary processing stopped before ${phase}`)
    }
    if (!consent.consented && options?.allowWithdrawnConsentForExit && !consent.collectionStopped) {
      deny(`Withdrawn consent must stop collection before ${phase}`)
    }
    this.authority.assertConsequentialAction(actor, {
      institutionId: input.tenantId,
      principalId: actor.principalId,
      action: 'ratify',
      resourceId: input.packageId,
      commitAt: input.generatedAt,
    })
    if (input.recipientGrantId) {
      const grant = this.grants.get(input.recipientGrantId)
      if (!grant) deny(`Recipient grant missing at ${phase}`)
      if (grant.institutionId !== input.tenantId || grant.workspaceId !== input.workspaceId) {
        deny(`Recipient grant tenant mismatch at ${phase}`)
      }
      if (grant.revokedAt && parseUtcTimestamp(grant.revokedAt, 'revokedAt') <= parseUtcTimestamp(input.generatedAt, 'generatedAt')) {
        deny(`Recipient grant revoked before ${phase}`)
      }
      if (parseUtcTimestamp(grant.expiresAt, 'expiresAt') <= parseUtcTimestamp(input.generatedAt, 'generatedAt')) {
        deny(`Recipient grant expired before ${phase}`)
      }
    }
    for (const sourceId of input.sourceIds) {
      const lookup = this.sources.lookup(input.tenantId, sourceId)
      if (lookup.status === 'missing') {
        deny(`Source ${sourceId} missing at ${phase}; narrative not invented`)
      }
    }
  }

  private buildPackage(
    input: SageMaterializeExitInput,
    adoptedDecisions: readonly SageInstitutionalDecisionRecord[],
  ): SageCustomerReadableExitPackage {
    const sourceReferenceManifest: SageSourceReferenceManifestItem[] = []
    const redactionManifest: SageRedactionManifestItem[] = []
    for (const sourceId of input.sourceIds) {
      const lookup = this.sources.lookup(input.tenantId, sourceId)
      if (lookup.status === 'missing') {
        deny(`Source ${sourceId} missing; exit package does not invent sources`)
      }
      const source = lookup.source
      const restricted = this.isRestricted(source)
      const item: SageSourceReferenceManifestItem = {
        sourceId: source.sourceId,
        sourceLocator: restricted ? '' : source.sourceLocator,
        sourceVersion: source.sourceVersion,
        contentDigest: restricted ? null : source.contentDigest,
        copyMade: false,
        availabilityStatus: restricted ? 'restricted' : source.availabilityStatus,
        redacted: restricted,
      }
      sourceReferenceManifest.push(item)
      if (restricted) {
        redactionManifest.push({
          resourceId: source.sourceId,
          reason: 'Source restriction, quarantine, or revocation rechecked before package use',
        })
      }
    }

    const adoptionEvents = adoptedDecisions
      .filter((decision) => decision.institutionId === input.tenantId)
      .map((decision) => ({
        decisionId: decision.decisionId,
        disposition: decision.disposition,
        documentHash: decision.documentHash,
        mandateId: decision.mandateId,
      }))

    const activeHolds = this.holds?.listActive(input.tenantId) ?? []
    const grant = input.recipientGrantId ? this.grants.get(input.recipientGrantId) ?? null : null
    const unsigned = {
      tenantId: requireFictionalId(input.tenantId, 'tenantId'),
      workspaceId: requireFictionalId(input.workspaceId, 'workspaceId'),
      contentVersion: requireText(input.contentVersion, 'contentVersion'),
      sourceReferenceManifest,
      adoptionEvents,
      redactionManifest,
      recipientGrant: grant ? cloneJson(grant) : null,
      retentionHoldState: {
        activeHoldIds: activeHolds.map((hold) => hold.id),
        destructionBlocked: activeHolds.length > 0,
      },
      generatedAt: input.generatedAt,
      auditCorrelationId: requireFictionalId(input.auditCorrelationId, 'auditCorrelationId'),
    }
    const packageDigest = sha256Hex(canonicalJsonStringify(unsigned))
    const manifest: SageExportExitManifest = {
      ...unsigned,
      packageDigest,
      signed: true,
      signatureKind: 'digest',
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    const adoptedRecords = adoptedDecisions
      .filter((decision) => decision.disposition === 'adopted' && decision.institutionId === input.tenantId)
      .map((decision) => ({
        decisionId: decision.decisionId,
        title: decision.title,
        documentVersion: decision.documentVersion,
        documentHash: decision.documentHash,
      }))
    return {
      manifest,
      readableSummaryEnCa:
        'FICTIONAL departure package. The institution may retain adopted records and source references without Nzila runtime.',
      readableSummaryFrCa:
        'Dossier de départ FICTIF. L’institution peut conserver les dossiers adoptés et les références de sources sans le runtime Nzila.',
      adoptedRecords,
      sourceReferences: sourceReferenceManifest,
      vendorRuntimeRequired: false,
      institutionMayRetainWithoutVendor: true,
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
  }

  private isRestricted(source: SageSourceAttestation): boolean {
    if (this.sourceRestrictions.has(source.sourceId)) return true
    return (
      source.availabilityStatus === 'revoked' ||
      source.availabilityStatus === 'quarantined' ||
      source.availabilityStatus === 'inaccessible' ||
      source.attestationStatus === 'quarantined'
    )
  }
}

export function exportManifestHasRequiredFields(manifest: SageExportExitManifest): boolean {
  const required: (keyof SageExportExitManifest)[] = [
    'tenantId',
    'workspaceId',
    'contentVersion',
    'sourceReferenceManifest',
    'adoptionEvents',
    'redactionManifest',
    'recipientGrant',
    'retentionHoldState',
    'packageDigest',
    'generatedAt',
    'auditCorrelationId',
  ]
  return required.every((key) => key in manifest)
}

export function assertExitPackageIntegrity(artifact: SageCustomerReadableExitPackage): void {
  const { packageDigest, signed: _signed, signatureKind: _kind, fictional: _f, fictionalLabel: _l, ...unsigned } =
    artifact.manifest
  const computed = sha256Hex(canonicalJsonStringify(unsigned))
  if (computed !== packageDigest) {
    conflict('Exit package digest does not match canonical manifest')
  }
}

function consentKey(institutionId: string, workspaceId: string): string {
  return `${institutionId}:${workspaceId}`
}
