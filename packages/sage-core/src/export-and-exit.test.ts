import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SAGE_FICTIONAL_LABEL } from './institutional-common'
import { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import {
  SageInstitutionalAuthorityService,
  type SageInstitutionalActor,
} from './institutional-authority'
import { SageSourceAttestationService } from './source-attestation'
import { SageDecisionAndAdoptionService } from './decision-adoption'
import {
  SageExportAndExitService,
  assertExitPackageIntegrity,
  exportManifestHasRequiredFields,
} from './export-and-exit'

const INST = 'SYN-INST-K7'
const WS = 'SYN-WS-K7'
const PKG = 'SYN-PKG-K7'
const SRC = 'SYN-SRC-K7'
const ACTOR = 'SYN-ACT-K7-DIR'

function director(): SageInstitutionalActor {
  return {
    principalId: ACTOR,
    institutionId: INST,
    actorKind: 'human',
    institutionPositionId: 'SYN-POS-K7',
    applicationRoles: ['decision_record_approver'],
    authenticated: true,
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

function setup() {
  const holds = new SageInstitutionalLegalHoldRegistry()
  const authority = new SageInstitutionalAuthorityService(holds)
  const actor = director()
  const drafter: SageInstitutionalActor = {
    ...director(),
    principalId: 'SYN-ACT-K7-FAC',
    actorKind: 'facilitator',
    institutionPositionId: 'SYN-POS-K7-FAC',
    applicationRoles: ['internal_reviewer'],
  }
  const admin = {
    ...director(),
    principalId: 'SYN-ACT-K7-ADM',
    applicationRoles: ['tenant_admin', 'organization_admin'],
  }
  authority.registerActor(actor)
  authority.registerActor(drafter)
  authority.registerActor(admin)
  authority.attestSeedMandate({
    id: 'SYN-MAN-K7',
    institutionId: INST,
    mandateInstrumentRef: 'SYN-INS-K7',
    instrumentVersion: '1',
    institutionPositionId: 'SYN-POS-K7',
    principalId: ACTOR,
    permittedActionSet: ['ratify', 'adopt', 'approve', 'attest_source'],
    resourceScope: [PKG, 'SYN-PKG-K7-B', 'SYN-DEC-K7', SRC],
    effectiveAt: '2026-01-01T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    issuer: 'Fictional K7 council',
    issuerVerification: 'verified',
    attestedAt: '2026-01-01T00:00:00Z',
    adoptionBasis: 'Fictional exit instrument',
    mandateKind: 'ordinary',
  })
  const sources = new SageSourceAttestationService(authority, holds)
  sources.register(actor, {
    sourceId: SRC,
    institutionId: INST,
    sourceLocator: 'synthetic:k7/manual-register/1',
    systemOfRecord: 'synthetic:k7-manual-register',
    sourceOwner: INST,
    authorityClass: 'authoritative_source_reference',
    sourceVersion: '1',
    occurredAt: '2026-02-01T00:00:00Z',
    capturedAt: '2026-02-02T00:00:00Z',
    accessBasis: 'fictional-manual-register',
    sensitivity: 'internal',
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  })
  const decisions = new SageDecisionAndAdoptionService(authority, holds)
  const draft = decisions.draft(drafter, {
    decisionId: 'SYN-DEC-K7',
    institutionId: INST,
    resourceId: 'SYN-DEC-K7',
    title: 'Fictional adopted continuity note',
    body: 'Fictional adopted body',
    documentVersion: '1',
    draftedAt: '2026-02-03T00:00:00Z',
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  })
  decisions.propose(drafter, draft.decisionId, '2026-02-03T01:00:00Z')
  const adopted = decisions.adopt(actor, {
    decisionId: draft.decisionId,
    adoptedDecisionId: 'SYN-DEC-K7-ADOPT',
    at: '2026-02-04T00:00:00Z',
    expectedDocumentHash: draft.documentHash,
  })
  const svc = new SageExportAndExitService(authority, sources, holds)
  svc.recordConsent({ institutionId: INST, workspaceId: WS, consentedAt: '2026-02-01T00:00:00Z' })
  svc.grantRecipient({
    grantId: 'SYN-GRT-K7',
    recipientId: 'SYN-RCP-K7',
    institutionId: INST,
    workspaceId: WS,
    grantedAt: '2026-02-01T00:00:00Z',
    expiresAt: '2026-12-31T00:00:00Z',
    purpose: 'Fictional authorized recipient review',
  })
  return { holds, authority, sources, decisions, svc, actor, admin, adopted }
}

function materializeInput(generatedAt = '2026-03-01T00:00:00Z') {
  return {
    packageId: PKG,
    tenantId: INST,
    workspaceId: WS,
    contentVersion: '1',
    generatedAt,
    auditCorrelationId: 'SYN-AUD-K7',
    recipientGrantId: 'SYN-GRT-K7',
    sourceIds: [SRC],
    fictional: true as const,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

describe('K7 ExportAndExit', () => {
  it('materializes a signed fictional exit package with every contract field', () => {
    const { svc, actor, adopted } = setup()
    const artifact = svc.materialize(actor, materializeInput(), [adopted])
    expect(exportManifestHasRequiredFields(artifact.manifest)).toBe(true)
    expect(artifact.manifest.signed).toBe(true)
    expect(artifact.manifest.packageDigest).toHaveLength(64)
    expect(artifact.fictionalLabel).toBe('FICTIONAL')
    expect(artifact.vendorRuntimeRequired).toBe(false)
    expect(artifact.institutionMayRetainWithoutVendor).toBe(true)
    expect(artifact.readableSummaryEnCa).toMatch(/FICTIONAL/)
    expect(artifact.readableSummaryFrCa).toMatch(/FICTIF/)
    expect(artifact.adoptedRecords[0]?.decisionId).toBe('SYN-DEC-K7-ADOPT')
    expect(artifact.sourceReferences[0]?.copyMade).toBe(false)
    assertExitPackageIntegrity(artifact)
  })

  it('O03 rechecks grant revocation after approval and before access', () => {
    const { svc, actor, adopted } = setup()
    svc.materialize(actor, materializeInput(), [adopted])
    svc.revokeGrant('SYN-GRT-K7', '2026-03-02T00:00:00Z')
    expect(() =>
      svc.access(actor, {
        packageId: PKG,
        tenantId: INST,
        workspaceId: WS,
        accessedAt: '2026-03-03T00:00:00Z',
        recipientGrantId: 'SYN-GRT-K7',
      }),
    ).toThrow(/revoked/)
  })

  it('O03 redacts a source restricted after approval when access is rechecked', () => {
    const { svc, actor, adopted } = setup()
    svc.materialize(actor, materializeInput(), [adopted])
    svc.restrictSource(SRC, 'revoked')
    const accessed = svc.access(actor, {
      packageId: PKG,
      tenantId: INST,
      workspaceId: WS,
      accessedAt: '2026-03-03T00:00:00Z',
      recipientGrantId: 'SYN-GRT-K7',
    })
    expect(accessed.sourceReferences[0]?.redacted).toBe(true)
    expect(accessed.manifest.redactionManifest[0]?.resourceId).toBe(SRC)
    expect(accessed.sourceReferences[0]?.sourceLocator).toBe('')
  })

  it('A14 withdrawal stops collection, places a hold, and produces an authorized exit package', () => {
    const { svc, actor, adopted, holds } = setup()
    const result = svc.withdrawConsent(actor, {
      institutionId: INST,
      workspaceId: WS,
      withdrawnAt: '2026-03-05T00:00:00Z',
      holdId: 'SYN-HLD-K7',
      package: materializeInput('2026-03-05T00:00:00Z'),
      adoptedDecisions: [adopted],
    })
    expect(result.consent.consented).toBe(false)
    expect(result.consent.collectionStopped).toBe(true)
    expect(result.consent.processingRestricted).toBe(true)
    expect(holds.isHeld(INST, 'export_package', PKG)).toBe(true)
    expect(result.exitPackage.institutionMayRetainWithoutVendor).toBe(true)
    expect(result.exitPackage.manifest.retentionHoldState.destructionBlocked).toBe(true)
  })

  it('refuses ordinary materialization after consent withdrawal and refuses admin without mandate', () => {
    const withdrawn = setup()
    withdrawn.svc.withdrawConsent(withdrawn.actor, {
      institutionId: INST,
      workspaceId: WS,
      withdrawnAt: '2026-03-05T00:00:00Z',
      holdId: 'SYN-HLD-K7-B',
      package: materializeInput('2026-03-05T00:00:00Z'),
      adoptedDecisions: [withdrawn.adopted],
    })
    expect(() =>
      withdrawn.svc.materialize(
        withdrawn.actor,
        { ...materializeInput('2026-03-06T00:00:00Z'), packageId: 'SYN-PKG-K7-B' },
        [withdrawn.adopted],
      ),
    ).toThrow(SageServiceError)
    const fresh = setup()
    expect(() => fresh.svc.materialize(fresh.admin, materializeInput(), [fresh.adopted])).toThrow(/mandate/)
  })

  it('EXIT-01 ends service with a customer-readable package that does not require vendor runtime', () => {
    const { svc, actor, adopted } = setup()
    const artifact = svc.endService(actor, materializeInput(), [adopted])
    expect(artifact.vendorRuntimeRequired).toBe(false)
    expect(artifact.institutionMayRetainWithoutVendor).toBe(true)
    expect(artifact.manifest.sourceReferenceManifest[0]?.sourceId).toBe(SRC)
  })

  it('refuses cross-tenant access without disclosing the package', () => {
    const { svc, actor, adopted, authority } = setup()
    svc.materialize(actor, materializeInput(), [adopted])
    const outsider = {
      ...director(),
      principalId: 'SYN-ACT-K7-OUT',
      institutionId: 'SYN-INST-OTHER',
    }
    authority.registerActor(outsider)
    expect(() =>
      svc.access(outsider, {
        packageId: PKG,
        tenantId: INST,
        workspaceId: WS,
        accessedAt: '2026-03-03T00:00:00Z',
        recipientGrantId: 'SYN-GRT-K7',
      }),
    ).toThrow(/Cross-tenant/)
  })
})
