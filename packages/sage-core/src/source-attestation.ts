// ─── @nzila/sage-core — K2 SourceAttestation ─────────────────────────────────
// Source identity, version, and hash/pin. Caller labels are not attestation.
// Conflicting sources remain conflicting. Missing sources stay missing.
// Location or timestamp in input JSON is not proof.

import { sha256Hex } from './export-scope'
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
} from './institutional-common'
import type { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import type {
  SageInstitutionalActor,
  SageInstitutionalAuthorityService,
} from './institutional-authority'

export const SAGE_AUTHORITY_CLASSES = [
  'authoritative_source_reference',
  'institution_attested_record',
  'derived_material',
  'interpretation',
  'reviewer_finding_draft',
  'adopted_human_decision',
] as const
export type SageAuthorityClass = (typeof SAGE_AUTHORITY_CLASSES)[number]

export const SAGE_SOURCE_AVAILABILITY = [
  'available',
  'missing',
  'revoked',
  'inaccessible',
  'quarantined',
] as const
export type SageSourceAvailability = (typeof SAGE_SOURCE_AVAILABILITY)[number]

export const SAGE_ATTESTATION_STATUSES = [
  'unverified',
  'attested',
  'quarantined',
  'uncertain',
  'missing',
] as const
export type SageAttestationStatus = (typeof SAGE_ATTESTATION_STATUSES)[number]

export const SAGE_RESTRICTED_SENSITIVITIES = [
  'legal_privilege',
  'personnel',
  'labour',
  'clinical',
  'complaint',
  'protected_disclosure',
  'adjudication',
] as const

export type SageCustodyEvent = {
  at: string
  actorId: string
  action: 'registered' | 'attested' | 'quarantined' | 'custody_noted' | 'transferred'
  note: string
}

export type SageSourceAttestation = {
  sourceId: string
  institutionId: string
  sourceLocator: string
  systemOfRecord: string
  sourceOwner: string
  authorityClass: SageAuthorityClass
  authorityInstrumentRef: string | null
  sourceVersion: string
  contentDigest: string | null
  occurredAt: string
  capturedAt: string
  accessBasis: string
  sensitivity: string
  availabilityStatus: SageSourceAvailability
  custodyTrail: readonly SageCustodyEvent[]
  userProvidedLabel: string | null
  independentlyAttested: boolean
  attestationStatus: SageAttestationStatus
  claimKey: string | null
  statement: string | null
  copyMade: boolean
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageSourceLookup =
  | { status: 'found'; source: SageSourceAttestation }
  | { status: 'missing'; sourceId: string; invented: false }

export type SageSourceConflict = {
  claimKey: string
  sourceIds: readonly string[]
  statements: readonly string[]
  collapsed: false
}

export type SageSourceRegisterInput = {
  sourceId: string
  institutionId: string
  sourceLocator: string
  systemOfRecord: string
  sourceOwner: string
  authorityClass: SageAuthorityClass
  authorityInstrumentRef?: string | null
  sourceVersion: string
  content?: string
  contentDigest?: string | null
  occurredAt: string
  capturedAt: string
  accessBasis: string
  sensitivity: string
  availabilityStatus?: SageSourceAvailability
  userProvidedLabel?: string | null
  claimKey?: string | null
  statement?: string | null
  copyMade?: boolean
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

const AUTHORITATIVE_CLASSES: readonly SageAuthorityClass[] = [
  'authoritative_source_reference',
  'institution_attested_record',
]

export class SageSourceAttestationService {
  private readonly sources = new Map<string, SageSourceAttestation>()

  constructor(
    private readonly authority: SageInstitutionalAuthorityService,
    private readonly holds?: SageInstitutionalLegalHoldRegistry,
  ) {}

  register(actor: SageInstitutionalActor, input: SageSourceRegisterInput): SageSourceAttestation {
    assertFictionalMark(input)
    assertNoClearScore(input, 'Source registration')
    if (actor.institutionId !== input.institutionId) {
      orgBoundary('Cross-institution source registration refused')
    }
    const sourceId = requireFictionalId(input.sourceId, 'sourceId')
    if (this.sources.has(sourceId)) invalidInput('Source identifier already exists')

    parseUtcTimestamp(input.occurredAt, 'occurredAt')
    parseUtcTimestamp(input.capturedAt, 'capturedAt')

    const copyMade = input.copyMade === true
    let contentDigest = input.contentDigest ?? null
    if (copyMade) {
      if (typeof input.content !== 'string' || !input.content.length) {
        invalidInput('A copied source requires content so a digest can be pinned')
      }
      const computed = sha256Hex(input.content)
      if (contentDigest && contentDigest !== computed) {
        deny('Provided contentDigest does not match copied content')
      }
      contentDigest = computed
    } else if (input.content !== undefined) {
      deny('Reference-mode sources must not copy source content')
    }

    const restricted = (SAGE_RESTRICTED_SENSITIVITIES as readonly string[]).includes(input.sensitivity)
    const labelledAuthoritative =
      typeof input.userProvidedLabel === 'string' &&
      /authoritative/i.test(input.userProvidedLabel)

    let authorityClass = input.authorityClass
    let attestationStatus: SageAttestationStatus = 'unverified'
    let availabilityStatus: SageSourceAvailability = input.availabilityStatus ?? 'available'
    let independentlyAttested = false

    // Caller self-label never promotes authority class or attestation.
    if (labelledAuthoritative && !AUTHORITATIVE_CLASSES.includes(authorityClass)) {
      authorityClass = input.authorityClass === 'interpretation' ? 'interpretation' : 'reviewer_finding_draft'
      attestationStatus = 'unverified'
    }
    if (restricted) {
      availabilityStatus = 'quarantined'
      attestationStatus = 'quarantined'
    }

    const stored: SageSourceAttestation = {
      sourceId,
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      sourceLocator: requireText(input.sourceLocator, 'sourceLocator'),
      systemOfRecord: requireText(input.systemOfRecord, 'systemOfRecord'),
      sourceOwner: requireFictionalId(input.sourceOwner, 'sourceOwner'),
      authorityClass,
      authorityInstrumentRef: input.authorityInstrumentRef
        ? requireFictionalId(input.authorityInstrumentRef, 'authorityInstrumentRef')
        : null,
      sourceVersion: requireText(input.sourceVersion, 'sourceVersion'),
      contentDigest,
      occurredAt: input.occurredAt,
      capturedAt: input.capturedAt,
      accessBasis: requireText(input.accessBasis, 'accessBasis'),
      sensitivity: requireText(input.sensitivity, 'sensitivity'),
      availabilityStatus,
      custodyTrail: [
        {
          at: input.capturedAt,
          actorId: actor.principalId,
          action: restricted ? 'quarantined' : 'registered',
          note: restricted
            ? 'Restricted material quarantined; permission is not inferred'
            : 'Registered without independent attestation',
        },
      ],
      userProvidedLabel: input.userProvidedLabel ?? null,
      independentlyAttested,
      attestationStatus,
      claimKey: input.claimKey ?? null,
      statement: input.statement ?? null,
      copyMade,
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    this.sources.set(sourceId, stored)
    return cloneJson(stored)
  }

  /**
   * Record a missing source as missing. Never invents locator, owner, or statement.
   */
  recordMissing(input: {
    sourceId: string
    institutionId: string
    capturedAt: string
    actorId: string
  }): SageSourceAttestation {
    const sourceId = requireFictionalId(input.sourceId, 'sourceId')
    if (this.sources.has(sourceId)) invalidInput('Source identifier already exists')
    parseUtcTimestamp(input.capturedAt, 'capturedAt')
    const stored: SageSourceAttestation = {
      sourceId,
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      sourceLocator: '',
      systemOfRecord: '',
      sourceOwner: '',
      authorityClass: 'interpretation',
      authorityInstrumentRef: null,
      sourceVersion: '',
      contentDigest: null,
      occurredAt: '',
      capturedAt: input.capturedAt,
      accessBasis: 'missing',
      sensitivity: 'unknown',
      availabilityStatus: 'missing',
      custodyTrail: [
        {
          at: input.capturedAt,
          actorId: requireFictionalId(input.actorId, 'actorId'),
          action: 'registered',
          note: 'Source missing; narrative not invented',
        },
      ],
      userProvidedLabel: null,
      independentlyAttested: false,
      attestationStatus: 'missing',
      claimKey: null,
      statement: null,
      copyMade: false,
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    this.sources.set(sourceId, stored)
    return cloneJson(stored)
  }

  lookup(institutionId: string, sourceId: string): SageSourceLookup {
    const source = this.sources.get(sourceId)
    if (!source || source.institutionId !== institutionId) {
      return { status: 'missing', sourceId, invented: false }
    }
    if (source.availabilityStatus === 'missing' || source.attestationStatus === 'missing') {
      return { status: 'missing', sourceId, invented: false }
    }
    return { status: 'found', source: cloneJson(source) }
  }

  attest(
    actor: SageInstitutionalActor,
    input: {
      sourceId: string
      institutionId: string
      resourceId: string
      authorityInstrumentRef: string
      attestedAt: string
      expectedOwner: string
      expectedVersion: string
      expectedOccurredAt: string
    },
  ): SageSourceAttestation {
    const source = this.requireSource(input.institutionId, input.sourceId)
    if (source.availabilityStatus === 'missing') {
      deny('Missing source cannot be attested or invented')
    }
    if (source.availabilityStatus === 'quarantined') {
      deny('Quarantined source cannot be attested')
    }
    this.authority.assertConsequentialAction(actor, {
      institutionId: input.institutionId,
      principalId: actor.principalId,
      action: 'attest_source',
      resourceId: input.resourceId,
      commitAt: input.attestedAt,
    })

    const ownerMismatch = source.sourceOwner !== input.expectedOwner
    const versionMismatch = source.sourceVersion !== input.expectedVersion
    const dateMismatch = source.occurredAt !== input.expectedOccurredAt
    if (ownerMismatch || versionMismatch || dateMismatch) {
      source.attestationStatus = 'uncertain'
      source.availabilityStatus = 'quarantined'
      source.independentlyAttested = false
      source.custodyTrail = [
        ...source.custodyTrail,
        {
          at: input.attestedAt,
          actorId: actor.principalId,
          action: 'quarantined',
          note: 'Owner, version, or occurrence date mismatch; no silent auto-correction',
        },
      ]
      return cloneJson(source)
    }

    source.independentlyAttested = true
    source.attestationStatus = 'attested'
    source.authorityInstrumentRef = requireFictionalId(
      input.authorityInstrumentRef,
      'authorityInstrumentRef',
    )
    source.custodyTrail = [
      ...source.custodyTrail,
      {
        at: input.attestedAt,
        actorId: actor.principalId,
        action: 'attested',
        note: 'Independently attested against instrument, owner, version, and occurrence date',
      },
    ]
    return cloneJson(source)
  }

  verifyPin(input: {
    institutionId: string
    sourceId: string
    expectedVersion: string
    expectedDigest?: string | null
  }): { matched: boolean; source: SageSourceAttestation } {
    const lookup = this.lookup(input.institutionId, input.sourceId)
    if (lookup.status === 'missing') {
      deny('Cannot verify a missing source pin')
    }
    const source = lookup.source
    const versionMatch = source.sourceVersion === input.expectedVersion
    const digestMatch =
      input.expectedDigest == null || source.contentDigest === input.expectedDigest
    if (!versionMatch || !digestMatch) {
      source.attestationStatus = 'uncertain'
      const live = this.sources.get(source.sourceId)
      if (live) live.attestationStatus = 'uncertain'
      return { matched: false, source: cloneJson(live ?? source) }
    }
    return { matched: true, source }
  }

  listConflicts(institutionId: string): SageSourceConflict[] {
    const byClaim = new Map<string, SageSourceAttestation[]>()
    for (const source of this.sources.values()) {
      if (source.institutionId !== institutionId) continue
      if (!source.claimKey || source.availabilityStatus === 'missing') continue
      const list = byClaim.get(source.claimKey) ?? []
      list.push(source)
      byClaim.set(source.claimKey, list)
    }
    const conflicts: SageSourceConflict[] = []
    for (const [claimKey, group] of byClaim) {
      const statements = [...new Set(group.map((s) => s.statement ?? ''))]
      if (group.length > 1 && statements.length > 1) {
        conflicts.push({
          claimKey,
          sourceIds: group.map((s) => s.sourceId),
          statements,
          collapsed: false,
        })
      }
    }
    return conflicts
  }

  transferCustody(input: {
    actor: SageInstitutionalActor
    sourceId: string
    institutionId: string
    resourceId: string
    successorInstrumentRef: string
    newOwner: string
    at: string
  }): SageSourceAttestation {
    const source = this.requireSource(input.institutionId, input.sourceId)
    this.authority.assertConsequentialAction(input.actor, {
      institutionId: input.institutionId,
      principalId: input.actor.principalId,
      action: 'transfer_custody',
      resourceId: input.resourceId,
      commitAt: input.at,
    })
    requireFictionalId(input.successorInstrumentRef, 'successorInstrumentRef')
    const previousOwner = source.sourceOwner
    source.sourceOwner = requireFictionalId(input.newOwner, 'newOwner')
    source.custodyTrail = [
      ...source.custodyTrail,
      {
        at: input.at,
        actorId: input.actor.principalId,
        action: 'transferred',
        note: `Custody transferred from ${previousOwner} under successor instrument ${input.successorInstrumentRef}`,
      },
    ]
    return cloneJson(source)
  }

  destroy(institutionId: string, sourceId: string): void {
    this.holds?.assertDestroyAllowed(institutionId, 'source', sourceId)
    this.requireSource(institutionId, sourceId)
    this.sources.delete(sourceId)
  }

  rewriteStatement(institutionId: string, sourceId: string, statement: string): void {
    this.holds?.assertRewriteAllowed(institutionId, 'source', sourceId)
    const source = this.requireSource(institutionId, sourceId)
    source.statement = statement
  }

  list(institutionId: string): SageSourceAttestation[] {
    return [...this.sources.values()]
      .filter((s) => s.institutionId === institutionId)
      .map(cloneJson)
  }

  snapshot(): SageSourceAttestation[] {
    return [...this.sources.values()].map(cloneJson)
  }

  restore(sources: readonly SageSourceAttestation[]): void {
    this.sources.clear()
    for (const source of sources) this.sources.set(source.sourceId, cloneJson(source))
  }

  private requireSource(institutionId: string, sourceId: string): SageSourceAttestation {
    const source = this.sources.get(sourceId)
    if (!source) notFound('Source')
    if (source.institutionId !== institutionId) notFound('Source')
    return source
  }
}

export function sourceHasRequiredFields(source: SageSourceAttestation): boolean {
  const required: (keyof SageSourceAttestation)[] = [
    'sourceId',
    'sourceLocator',
    'systemOfRecord',
    'sourceOwner',
    'authorityClass',
    'authorityInstrumentRef',
    'sourceVersion',
    'contentDigest',
    'occurredAt',
    'capturedAt',
    'accessBasis',
    'sensitivity',
    'availabilityStatus',
    'custodyTrail',
  ]
  return required.every((key) => key in source)
}

export function digestForContent(content: string): string {
  return sha256Hex(content)
}
