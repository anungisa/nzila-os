// ─── @nzila/sage-core — K1 InstitutionalAuthority ───────────────────────────
// Competent mandate binding for consequential institutional action.
// Authentication, tenant admin, platform role, and application membership
// cannot substitute for an attested mandate. Expiry and revocation are
// rechecked at commit time. Acting and succession require explicit instruments.

import { invalidInput, notFound, orgBoundary } from './service-errors'
import {
  assertFictionalMark,
  assertNoClearScore,
  cloneJson,
  deny,
  parseUtcTimestamp,
  requireFictionalId,
  requireText,
  SAGE_FICTIONAL_LABEL,
  type SageInstitutionalActorKind,
} from './institutional-common'
import type { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'

export const SAGE_MANDATE_KINDS = [
  'ordinary',
  'acting',
  'succession',
  'emergency_precommitted',
] as const
export type SageMandateKind = (typeof SAGE_MANDATE_KINDS)[number]

export const SAGE_ISSUER_VERIFICATION_STATES = ['verified', 'unverified', 'failed'] as const
export type SageIssuerVerification = (typeof SAGE_ISSUER_VERIFICATION_STATES)[number]

export const SAGE_CONSEQUENTIAL_ACTIONS = [
  'ratify',
  'adopt',
  'approve',
  'delegate',
  'certify',
  'attest_source',
  'adopt_interpretation',
  'authorize_intervention',
  'grant_authority',
  'record_evidence',
  'transfer_custody',
] as const
export type SageConsequentialAction = (typeof SAGE_CONSEQUENTIAL_ACTIONS)[number]

export type SageInstitutionalMandate = {
  id: string
  institutionId: string
  mandateInstrumentRef: string
  instrumentVersion: string
  institutionPositionId: string
  principalId: string
  permittedActionSet: readonly string[]
  resourceScope: readonly string[]
  effectiveAt: string
  expiresAt: string
  revokedAt: string | null
  issuer: string
  issuerVerification: SageIssuerVerification
  attestedAt: string
  adoptionBasis: string
  mandateKind: SageMandateKind
  predecessorMandateId: string | null
  successorOfPrincipalId: string | null
  usedAt: string | null
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageInstitutionalActor = {
  principalId: string
  institutionId: string
  actorKind: SageInstitutionalActorKind
  institutionPositionId: string
  applicationRoles: readonly string[]
  authenticated: boolean
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageMandateMintRequest = Omit<
  SageInstitutionalMandate,
  'revokedAt' | 'usedAt' | 'fictional' | 'fictionalLabel' | 'predecessorMandateId' | 'successorOfPrincipalId'
> & {
  predecessorMandateId?: string | null
  successorOfPrincipalId?: string | null
}

export type SageConsequentialActionRequest = {
  institutionId: string
  principalId: string
  action: string
  resourceId: string
  commitAt: string
  viewedAt?: string
  draftAuthorId?: string
  separationOfDuties?: boolean
}

export type SageMandateAuditEvent = {
  at: string
  institutionId: string
  principalId: string
  action: string
  resourceId: string
  mandateId: string | null
  outcome: 'allowed' | 'denied'
  reason: string
}

export type SageHistoricalMandateEvaluation = {
  mandateId: string
  validAt: string
  historicallyValid: boolean
  currentStatus: 'active' | 'expired' | 'revoked' | 'not_yet_effective'
}

export type SageInstitutionalAuthoritySnapshot = {
  actors: SageInstitutionalActor[]
  mandates: SageInstitutionalMandate[]
  audit: SageMandateAuditEvent[]
  committedWrites: Array<[string, unknown]>
}

function uniqueStrings(values: readonly string[], field: string): string[] {
  if (!values.length) invalidInput(`${field} must not be empty`)
  const cleaned = values.map((v, i) => requireText(v, `${field}[${i}]`))
  if (new Set(cleaned).size !== cleaned.length) invalidInput(`${field} contains duplicates`)
  return cleaned
}

export class SageInstitutionalAuthorityService {
  private readonly actors = new Map<string, SageInstitutionalActor>()
  private readonly mandates = new Map<string, SageInstitutionalMandate>()
  private readonly audit: SageMandateAuditEvent[] = []
  private readonly committedWrites = new Map<string, unknown>()

  constructor(private readonly holds?: SageInstitutionalLegalHoldRegistry) {}

  registerActor(actor: SageInstitutionalActor): SageInstitutionalActor {
    assertFictionalMark(actor)
    const stored: SageInstitutionalActor = {
      principalId: requireFictionalId(actor.principalId, 'principalId'),
      institutionId: requireFictionalId(actor.institutionId, 'institutionId'),
      actorKind: actor.actorKind,
      institutionPositionId: requireFictionalId(actor.institutionPositionId, 'institutionPositionId'),
      applicationRoles: [...actor.applicationRoles],
      authenticated: actor.authenticated === true,
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    if (!['human', 'system', 'ai', 'facilitator'].includes(stored.actorKind)) {
      invalidInput('Unknown actor kind')
    }
    this.actors.set(stored.principalId, stored)
    return cloneJson(stored)
  }

  mintMandate(actor: SageInstitutionalActor, request: SageMandateMintRequest): SageInstitutionalMandate {
    assertNoClearScore(request, 'Mandate mint')
    this.requireRegisteredActor(actor)
    if (actor.actorKind !== 'human') {
      deny('System, AI, and facilitator actors cannot mint institutional authority')
    }
    if (request.issuerVerification !== 'verified') {
      deny('Mandate mint requires customer-valid issuer verification')
    }
    requireText(request.mandateInstrumentRef, 'mandateInstrumentRef')
    requireText(request.instrumentVersion, 'instrumentVersion')
    requireText(request.issuer, 'issuer')
    requireText(request.adoptionBasis, 'adoptionBasis')

    const mintingMandate = this.findEffectiveMandate({
      institutionId: actor.institutionId,
      principalId: actor.principalId,
      action: 'grant_authority',
      resourceId: request.resourceScope[0] ?? '',
      at: request.attestedAt,
    })
    const adminLike = actor.applicationRoles.some((role) =>
      ['platform_admin', 'organization_admin', 'tenant_admin'].includes(role),
    )
    if (!mintingMandate) {
      if (adminLike || actor.authenticated) {
        deny(
          'Tenant admin, platform role, or authentication cannot mint authority without a customer-valid instrument and issuer verification bound to a granting mandate',
        )
      }
      deny('No granting mandate for authority mint')
    }

    return this.storeMandate(request)
  }

  /**
   * Seed a customer-attested mandate. Used for fictional fixtures and for the
   * first instrument in an institution. Still requires issuer verification and
   * a complete instrument; admin role is irrelevant.
   */
  attestSeedMandate(request: SageMandateMintRequest): SageInstitutionalMandate {
    assertNoClearScore(request, 'Seed mandate')
    if (request.issuerVerification !== 'verified') {
      deny('Seed mandate requires issuer verification')
    }
    return this.storeMandate(request)
  }

  recordActingMandate(
    grantor: SageInstitutionalActor,
    request: SageMandateMintRequest,
  ): SageInstitutionalMandate {
    this.requireHuman(grantor)
    if (request.mandateKind !== 'acting') invalidInput('Acting mandateKind required')
    const predecessorId = requireFictionalId(request.predecessorMandateId, 'predecessorMandateId')
    const predecessor = this.mandates.get(predecessorId)
    if (!predecessor) notFound('Predecessor mandate')
    if (predecessor.institutionId !== grantor.institutionId) {
      orgBoundary('Acting mandate cannot cross institutions')
    }
    this.assertMandateCurrentlyGrantable(predecessor, request.attestedAt)
    this.assertAction(grantor, {
      institutionId: grantor.institutionId,
      principalId: grantor.principalId,
      action: 'delegate',
      resourceId: predecessor.resourceScope[0] ?? '',
      commitAt: request.attestedAt,
    })
    if (parseUtcTimestamp(request.expiresAt, 'expiresAt') > parseUtcTimestamp(predecessor.expiresAt, 'predecessor.expiresAt')) {
      deny('Acting mandate cannot outlive the predecessor mandate')
    }
    for (const action of request.permittedActionSet) {
      if (!predecessor.permittedActionSet.includes(action)) {
        deny('Acting mandate cannot exceed predecessor permitted actions')
      }
    }
    return this.storeMandate({ ...request, predecessorMandateId: predecessorId })
  }

  recordSuccession(
    adopter: SageInstitutionalActor,
    request: SageMandateMintRequest,
  ): SageInstitutionalMandate {
    this.requireHuman(adopter)
    if (request.mandateKind !== 'succession') invalidInput('Succession mandateKind required')
    const predecessorId = requireFictionalId(request.predecessorMandateId, 'predecessorMandateId')
    const predecessor = this.mandates.get(predecessorId)
    if (!predecessor) notFound('Predecessor mandate')
    if (predecessor.institutionId !== request.institutionId) {
      orgBoundary('Succession cannot silently inherit another institution')
    }
    this.assertAction(adopter, {
      institutionId: adopter.institutionId,
      principalId: adopter.principalId,
      action: 'grant_authority',
      resourceId: request.resourceScope[0] ?? predecessor.resourceScope[0] ?? '',
      commitAt: request.attestedAt,
    })
    if (request.principalId === predecessor.principalId) {
      deny('Succession requires a distinct successor principal')
    }
    // Successor rights are only those explicitly adopted on the new instrument.
    return this.storeMandate({
      ...request,
      predecessorMandateId: predecessorId,
      successorOfPrincipalId: predecessor.principalId,
    })
  }

  revokeMandate(input: {
    mandateId: string
    revokedAt: string
    actor: SageInstitutionalActor
  }): SageInstitutionalMandate {
    this.requireHuman(input.actor)
    const mandate = this.mandates.get(requireFictionalId(input.mandateId, 'mandateId'))
    if (!mandate) notFound('Mandate')
    if (mandate.institutionId !== input.actor.institutionId) {
      orgBoundary('Cross-institution mandate revocation refused')
    }
    this.assertAction(input.actor, {
      institutionId: input.actor.institutionId,
      principalId: input.actor.principalId,
      action: 'grant_authority',
      resourceId: mandate.resourceScope[0] ?? '',
      commitAt: input.revokedAt,
    })
    parseUtcTimestamp(input.revokedAt, 'revokedAt')
    // Revocation is append-only even under legal hold; rewrite of instrument fields is not.
    mandate.revokedAt = input.revokedAt
    return cloneJson(mandate)
  }

  getMandate(mandateId: string): SageInstitutionalMandate {
    const mandate = this.mandates.get(mandateId)
    if (!mandate) notFound('Mandate')
    return cloneJson(mandate)
  }

  listMandates(institutionId: string): SageInstitutionalMandate[] {
    return [...this.mandates.values()]
      .filter((m) => m.institutionId === institutionId)
      .map(cloneJson)
  }

  listActors(institutionId: string): SageInstitutionalActor[] {
    return [...this.actors.values()]
      .filter((actor) => actor.institutionId === institutionId)
      .map(cloneJson)
  }

  getActor(principalId: string): SageInstitutionalActor | null {
    const actor = this.actors.get(principalId)
    return actor ? cloneJson(actor) : null
  }

  snapshot(): SageInstitutionalAuthoritySnapshot {
    return {
      actors: [...this.actors.values()].map(cloneJson),
      mandates: [...this.mandates.values()].map(cloneJson),
      audit: this.audit.map(cloneJson),
      committedWrites: [...this.committedWrites.entries()].map(([key, value]) => [key, cloneJson(value)]),
    }
  }

  restore(snapshot: SageInstitutionalAuthoritySnapshot): void {
    this.actors.clear()
    this.mandates.clear()
    this.audit.length = 0
    this.committedWrites.clear()
    for (const actor of snapshot.actors) this.actors.set(actor.principalId, cloneJson(actor))
    for (const mandate of snapshot.mandates) this.mandates.set(mandate.id, cloneJson(mandate))
    this.audit.push(...snapshot.audit.map(cloneJson))
    for (const [key, value] of snapshot.committedWrites) this.committedWrites.set(key, cloneJson(value))
  }

  evaluateHistoricalMandate(mandateId: string, at: string): SageHistoricalMandateEvaluation {
    const mandate = this.mandates.get(requireFictionalId(mandateId, 'mandateId'))
    if (!mandate) notFound('Mandate')
    const t = parseUtcTimestamp(at, 'at')
    const historicallyValid =
      mandate.issuerVerification === 'verified' &&
      parseUtcTimestamp(mandate.effectiveAt, 'effectiveAt') <= t &&
      t < parseUtcTimestamp(mandate.expiresAt, 'expiresAt') &&
      (mandate.revokedAt === null || t < parseUtcTimestamp(mandate.revokedAt, 'revokedAt'))
    let currentStatus: SageHistoricalMandateEvaluation['currentStatus'] = 'active'
    if (mandate.revokedAt) currentStatus = 'revoked'
    else if (t >= parseUtcTimestamp(mandate.expiresAt, 'expiresAt')) currentStatus = 'expired'
    else if (t < parseUtcTimestamp(mandate.effectiveAt, 'effectiveAt')) currentStatus = 'not_yet_effective'
    return { mandateId: mandate.id, validAt: at, historicallyValid, currentStatus }
  }

  assertConsequentialAction(
    actor: SageInstitutionalActor,
    request: SageConsequentialActionRequest,
  ): SageInstitutionalMandate {
    assertNoClearScore(request, 'Consequential action')
    this.requireRegisteredActor(actor)
    parseUtcTimestamp(request.commitAt, 'commitAt')
    if (request.viewedAt) parseUtcTimestamp(request.viewedAt, 'viewedAt')

    if (actor.institutionId !== request.institutionId) {
      this.recordAudit(request, null, 'denied', 'cross-institution')
      notFound('Institutional resource')
    }
    if (!actor.authenticated) {
      this.recordAudit(request, null, 'denied', 'unauthenticated')
      deny('Authentication is required and is not itself a mandate')
    }
    if (actor.actorKind !== 'human') {
      this.recordAudit(request, null, 'denied', 'non-human actor')
      deny('System, AI, and facilitator actors cannot perform consequential institutional actions')
    }
    if (actor.principalId !== request.principalId) {
      this.recordAudit(request, null, 'denied', 'principal mismatch')
      deny('Principal mismatch')
    }
    if (
      request.separationOfDuties &&
      request.draftAuthorId &&
      request.draftAuthorId === actor.principalId &&
      (request.action === 'adopt' || request.action === 'ratify' || request.action === 'adopt_interpretation')
    ) {
      this.recordAudit(request, null, 'denied', 'creator/approver conflict')
      deny('Draft author cannot adopt or ratify their own finding')
    }

    const mandate = this.findEffectiveMandate({
      institutionId: request.institutionId,
      principalId: request.principalId,
      action: request.action,
      resourceId: request.resourceId,
      at: request.commitAt,
      positionId: actor.institutionPositionId,
    })
    if (!mandate) {
      this.recordAudit(request, null, 'denied', 'missing or invalid mandate')
      deny(
        'Consequential action requires an effective attested mandate; tenant admin, platform role, or authentication cannot substitute',
      )
    }
    this.recordAudit(request, mandate.id, 'allowed', 'mandate effective at commit')
    return cloneJson(mandate)
  }

  /**
   * Recheck mandate at commit time. If the mandate expired or was revoked
   * between view and submit, refuse and do not invoke the write.
   */
  commitConsequentialAction<T>(
    actor: SageInstitutionalActor,
    request: SageConsequentialActionRequest,
    write: (mandate: SageInstitutionalMandate) => T,
  ): T {
    const mandate = this.assertConsequentialAction(actor, request)
    if (mandate.mandateKind === 'emergency_precommitted') {
      const live = this.mandates.get(mandate.id)
      if (!live) notFound('Mandate')
      if (live.usedAt) deny('Emergency mandate is one-use and already consumed')
      live.usedAt = request.commitAt
    }
    const result = write(mandate)
    this.committedWrites.set(`${request.institutionId}:${request.resourceId}:${request.action}:${request.commitAt}`, result)
    return result
  }

  destroyMandate(institutionId: string, mandateId: string): void {
    this.holds?.assertDestroyAllowed(institutionId, 'mandate', mandateId)
    const mandate = this.mandates.get(mandateId)
    if (!mandate || mandate.institutionId !== institutionId) notFound('Mandate')
    this.holds?.assertRewriteAllowed(institutionId, 'mandate', mandateId)
    this.mandates.delete(mandateId)
  }

  rewriteMandateInstrument(institutionId: string, mandateId: string, instrumentVersion: string): void {
    this.holds?.assertRewriteAllowed(institutionId, 'mandate', mandateId)
    const mandate = this.mandates.get(mandateId)
    if (!mandate || mandate.institutionId !== institutionId) notFound('Mandate')
    mandate.instrumentVersion = requireText(instrumentVersion, 'instrumentVersion')
  }

  auditTrail(): readonly SageMandateAuditEvent[] {
    return this.audit.map(cloneJson)
  }

  committedWriteCount(): number {
    return this.committedWrites.size
  }

  private storeMandate(request: SageMandateMintRequest): SageInstitutionalMandate {
    const id = requireFictionalId(request.id, 'id')
    if (this.mandates.has(id)) invalidInput('Mandate identifier already exists')
    const effectiveAt = request.effectiveAt
    const expiresAt = request.expiresAt
    if (parseUtcTimestamp(effectiveAt, 'effectiveAt') >= parseUtcTimestamp(expiresAt, 'expiresAt')) {
      invalidInput('Mandate effectiveAt must precede expiresAt')
    }
    parseUtcTimestamp(request.attestedAt, 'attestedAt')
    if (!SAGE_MANDATE_KINDS.includes(request.mandateKind)) invalidInput('Unknown mandateKind')
    const stored: SageInstitutionalMandate = {
      id,
      institutionId: requireFictionalId(request.institutionId, 'institutionId'),
      mandateInstrumentRef: requireFictionalId(request.mandateInstrumentRef, 'mandateInstrumentRef'),
      instrumentVersion: requireText(request.instrumentVersion, 'instrumentVersion'),
      institutionPositionId: requireFictionalId(request.institutionPositionId, 'institutionPositionId'),
      principalId: requireFictionalId(request.principalId, 'principalId'),
      permittedActionSet: uniqueStrings(request.permittedActionSet, 'permittedActionSet'),
      resourceScope: uniqueStrings(request.resourceScope, 'resourceScope').map((idValue, i) =>
        requireFictionalId(idValue, `resourceScope[${i}]`),
      ),
      effectiveAt,
      expiresAt,
      revokedAt: null,
      issuer: requireText(request.issuer, 'issuer'),
      issuerVerification: request.issuerVerification,
      attestedAt: request.attestedAt,
      adoptionBasis: requireText(request.adoptionBasis, 'adoptionBasis'),
      mandateKind: request.mandateKind,
      predecessorMandateId: request.predecessorMandateId ?? null,
      successorOfPrincipalId: request.successorOfPrincipalId ?? null,
      usedAt: null,
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    if (stored.issuerVerification !== 'verified') {
      deny('Unverified issuer cannot bind a mandate')
    }
    this.mandates.set(stored.id, stored)
    return cloneJson(stored)
  }

  private findEffectiveMandate(input: {
    institutionId: string
    principalId: string
    action: string
    resourceId: string
    at: string
    positionId?: string
  }): SageInstitutionalMandate | undefined {
    const t = parseUtcTimestamp(input.at, 'at')
    return [...this.mandates.values()].find((mandate) => {
      if (mandate.institutionId !== input.institutionId) return false
      if (mandate.principalId !== input.principalId) return false
      if (input.positionId && mandate.institutionPositionId !== input.positionId) return false
      if (mandate.issuerVerification !== 'verified') return false
      if (!mandate.permittedActionSet.includes(input.action)) return false
      if (!mandate.resourceScope.includes(input.resourceId)) return false
      if (mandate.revokedAt !== null && t >= parseUtcTimestamp(mandate.revokedAt, 'revokedAt')) return false
      if (t < parseUtcTimestamp(mandate.effectiveAt, 'effectiveAt')) return false
      if (t >= parseUtcTimestamp(mandate.expiresAt, 'expiresAt')) return false
      if (mandate.mandateKind === 'emergency_precommitted' && mandate.usedAt) return false
      return true
    })
  }

  private assertMandateCurrentlyGrantable(mandate: SageInstitutionalMandate, at: string): void {
    const t = parseUtcTimestamp(at, 'at')
    if (mandate.revokedAt) deny('Predecessor mandate is revoked')
    if (t < parseUtcTimestamp(mandate.effectiveAt, 'effectiveAt')) deny('Predecessor mandate is not yet effective')
    if (t >= parseUtcTimestamp(mandate.expiresAt, 'expiresAt')) deny('Predecessor mandate is expired')
  }

  private requireRegisteredActor(actor: SageInstitutionalActor): SageInstitutionalActor {
    assertFictionalMark(actor)
    const stored = this.actors.get(actor.principalId)
    if (!stored) deny('Unknown institutional actor')
    if (stored.institutionId !== actor.institutionId) orgBoundary('Actor institution mismatch')
    return stored
  }

  private requireHuman(actor: SageInstitutionalActor): void {
    this.requireRegisteredActor(actor)
    if (actor.actorKind !== 'human') {
      deny('A human actor is required')
    }
  }

  private assertAction(actor: SageInstitutionalActor, request: SageConsequentialActionRequest): void {
    this.assertConsequentialAction(actor, request)
  }

  private recordAudit(
    request: SageConsequentialActionRequest,
    mandateId: string | null,
    outcome: 'allowed' | 'denied',
    reason: string,
  ): void {
    this.audit.push({
      at: request.commitAt,
      institutionId: request.institutionId,
      principalId: request.principalId,
      action: request.action,
      resourceId: request.resourceId,
      mandateId,
      outcome,
      reason,
    })
  }
}

export function mandateHasRequiredFields(mandate: SageInstitutionalMandate): boolean {
  const required: (keyof SageInstitutionalMandate)[] = [
    'institutionId',
    'mandateInstrumentRef',
    'instrumentVersion',
    'institutionPositionId',
    'principalId',
    'permittedActionSet',
    'resourceScope',
    'effectiveAt',
    'expiresAt',
    'revokedAt',
    'issuer',
    'issuerVerification',
    'attestedAt',
    'adoptionBasis',
  ]
  return required.every((key) => key in mandate)
}
