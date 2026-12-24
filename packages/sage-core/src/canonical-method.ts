// ─── @nzila/sage-core — K8 CanonicalMethod ──────────────────────────────────
// Pins OCI method 1.1, five phases, OCRA Recognition ownership, CLEAR
// vocabulary, and bilingual semantic authorization parity. CLEAR adds no score.
// No Union Eyes runtime import. Fictional fixtures only.

import { canonicalJsonStringify, sha256Hex } from './export-scope'
import { invalidInput } from './service-errors'
import {
  assertNoClearScore,
  cloneJson,
  deny,
  requireText,
  SAGE_FICTIONAL_LABEL,
} from './institutional-common'
import {
  SAGE_CLEAR_CONFIDENCE_LEVELS,
  SAGE_CLEAR_PILLARS,
  SAGE_CLEAR_PILLAR_QUESTIONS,
  SAGE_CLEAR_RUBRIC_DIMENSIONS,
  SAGE_CLEAR_TIERS,
  SAGE_CLEAR_TIER_MINIMUM_PACKAGE,
  assertClearCanon,
} from './clear-method'

export const SAGE_OCI_METHOD_VERSION = '1.1' as const
export const SAGE_OCI_METHOD_EFFECTIVE_AT = '2026-08-31' as const
export const SAGE_OCI_EXPANSION = 'Organizational Continuity Intelligence' as const
export const SAGE_OCRA_EXPANSION = 'Organizational Continuity Recognition Assessment' as const
export const SAGE_OCRA_ROLE = 'recognition-phase-instrument-within-oci' as const

export const SAGE_OCI_PHASES = [
  {
    id: 'recognition',
    ordinal: 1,
    name: 'Recognition',
    productLayer: 'P1',
    productFamily: 'OCRA',
  },
  {
    id: 'mapping',
    ordinal: 2,
    name: 'Mapping',
    productLayer: 'P2',
    productFamily: 'Governance Entropy Workbook',
  },
  {
    id: 'stabilization',
    ordinal: 3,
    name: 'Stabilization',
    productLayer: 'P3',
    productFamily: 'OCI Diagnostic & Stabilization',
  },
  {
    id: 'infrastructure',
    ordinal: 4,
    name: 'Infrastructure',
    productLayer: 'P4',
    productFamily: 'OCI Runtime',
  },
  {
    id: 'intelligence',
    ordinal: 5,
    name: 'Intelligence',
    productLayer: 'P5',
    productFamily: 'OCI Intelligence Network',
  },
] as const
export type SageOciPhaseId = (typeof SAGE_OCI_PHASES)[number]['id']

export const SAGE_METHOD_AUTHORIZATION_IDS = [
  'adopt',
  'decline',
  'defer',
  'challenge',
  'review',
  'export',
  'withdraw_consent',
] as const
export type SageMethodAuthorizationId = (typeof SAGE_METHOD_AUTHORIZATION_IDS)[number]

export type SageBilingualTerm = {
  authorizationId: SageMethodAuthorizationId
  enCa: string
  frCa: string
}

export const SAGE_CANONICAL_BILINGUAL_VOCABULARY: readonly SageBilingualTerm[] = [
  { authorizationId: 'adopt', enCa: 'Adopt', frCa: 'Adopter' },
  { authorizationId: 'decline', enCa: 'Decline', frCa: 'Refuser' },
  { authorizationId: 'defer', enCa: 'Defer', frCa: 'Reporter' },
  { authorizationId: 'challenge', enCa: 'Challenge', frCa: 'Contester' },
  { authorizationId: 'review', enCa: 'Review', frCa: 'Examiner' },
  { authorizationId: 'export', enCa: 'Export', frCa: 'Exporter' },
  { authorizationId: 'withdraw_consent', enCa: 'Withdraw consent', frCa: 'Retirer le consentement' },
]

export const SAGE_CLEAR_PILLAR_VOCABULARY_FR: Record<(typeof SAGE_CLEAR_PILLARS)[number], string> = {
  continuity: 'Continuité',
  legitimacy: 'Légitimité',
  evidence: 'Preuve',
  accountability: 'Responsabilisation',
  readiness: 'Préparation',
}

export type SageCanonicalMethodContract = {
  ociMethodVersion: typeof SAGE_OCI_METHOD_VERSION
  ociMethodEffectiveAt: typeof SAGE_OCI_METHOD_EFFECTIVE_AT
  ociExpansion: typeof SAGE_OCI_EXPANSION
  phases: typeof SAGE_OCI_PHASES
  ocraRole: typeof SAGE_OCRA_ROLE
  ocraOwnsRecognitionScore: true
  clearAddsScore: false
  clearPillars: typeof SAGE_CLEAR_PILLARS
  clearConfidenceLevels: typeof SAGE_CLEAR_CONFIDENCE_LEVELS
  clearRubricDimensions: typeof SAGE_CLEAR_RUBRIC_DIMENSIONS
  clearTiers: typeof SAGE_CLEAR_TIERS
  bilingualVocabulary: typeof SAGE_CANONICAL_BILINGUAL_VOCABULARY
  secondAssessmentClock: false
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export const SAGE_UE_PARITY_LIMITATION = {
  ueSourceChanged: false,
  ueRuntimeImported: false,
  ueExecutedScoringFixturesConsumed: false,
  reason:
    'UE-executed method fixtures in apps/union-eyes/lib/integration/__fixtures__/ociFixtures.ts import ICRA scoring and runtime contracts. Consuming those fixtures would import Union Eyes runtime. SAGE therefore proves method-contract parity on the SAGE side and records this limitation. Union Eyes source was not edited.',
} as const

export function canonicalMethodContract(): SageCanonicalMethodContract {
  return {
    ociMethodVersion: SAGE_OCI_METHOD_VERSION,
    ociMethodEffectiveAt: SAGE_OCI_METHOD_EFFECTIVE_AT,
    ociExpansion: SAGE_OCI_EXPANSION,
    phases: SAGE_OCI_PHASES,
    ocraRole: SAGE_OCRA_ROLE,
    ocraOwnsRecognitionScore: true,
    clearAddsScore: false,
    clearPillars: SAGE_CLEAR_PILLARS,
    clearConfidenceLevels: SAGE_CLEAR_CONFIDENCE_LEVELS,
    clearRubricDimensions: SAGE_CLEAR_RUBRIC_DIMENSIONS,
    clearTiers: SAGE_CLEAR_TIERS,
    bilingualVocabulary: SAGE_CANONICAL_BILINGUAL_VOCABULARY,
    secondAssessmentClock: false,
    fictional: true,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

export function canonicalMethodDigest(): string {
  return sha256Hex(canonicalJsonStringify(canonicalMethodContract()))
}

export function assertCanonicalMethod(value: unknown, context: string): SageCanonicalMethodContract {
  assertNoClearScore(value, context)
  assertClearCanon(value, context)
  const contract = canonicalMethodContract()
  if (!value || typeof value !== 'object') {
    deny(`${context} must declare the canonical method contract`)
  }
  const record = value as Record<string, unknown>
  if (record.ociMethodVersion !== SAGE_OCI_METHOD_VERSION) {
    deny(`${context} must pin OCI method version 1.1`)
  }
  if (record.ocraOwnsRecognitionScore !== true) {
    deny(`${context} must leave Recognition scoring with OCRA`)
  }
  if (record.clearAddsScore === true) {
    deny(`${context} must not add a CLEAR score`)
  }
  if (record.secondAssessmentClock === true) {
    deny(`${context} must not introduce a second assessment clock`)
  }
  if ('ocraScore' in record || 'recognitionBand' in record || 'clearScore' in record) {
    deny(`${context} must not introduce a competing recognition or CLEAR score`)
  }
  return cloneJson(contract)
}

export function resolveAuthorizationFromLabel(
  locale: 'en-CA' | 'fr-CA',
  label: string,
): SageMethodAuthorizationId {
  const text = requireText(label, 'label')
  const match = SAGE_CANONICAL_BILINGUAL_VOCABULARY.find((term) =>
    locale === 'en-CA' ? term.enCa === text : term.frCa === text,
  )
  if (!match) invalidInput(`Unknown ${locale} method label`)
  return match.authorizationId
}

export function assertBilingualSemanticParity(): void {
  for (const term of SAGE_CANONICAL_BILINGUAL_VOCABULARY) {
    const fromEn = resolveAuthorizationFromLabel('en-CA', term.enCa)
    const fromFr = resolveAuthorizationFromLabel('fr-CA', term.frCa)
    if (fromEn !== fromFr || fromEn !== term.authorizationId) {
      deny('Translated status or button does not mean the same authorization')
    }
  }
  if (SAGE_CANONICAL_BILINGUAL_VOCABULARY.length !== SAGE_METHOD_AUTHORIZATION_IDS.length) {
    deny('Bilingual vocabulary is incomplete')
  }
}

export function assertFivePhases(phases: readonly { id: string; ordinal: number; name: string }[]): void {
  if (phases.length !== 5) deny('Canonical method requires exactly five OCI phases')
  for (let i = 0; i < SAGE_OCI_PHASES.length; i += 1) {
    const expected = SAGE_OCI_PHASES[i]
    const actual = phases[i]
    if (!actual || actual.id !== expected.id || actual.ordinal !== expected.ordinal || actual.name !== expected.name) {
      deny('OCI phase spine does not match the canonical five phases')
    }
  }
}

export function assertClearVocabularyBound(): void {
  if (SAGE_CLEAR_PILLARS.join(',') !== 'continuity,legitimacy,evidence,accountability,readiness') {
    deny('CLEAR pillars drifted from canonical vocabulary')
  }
  for (const pillar of SAGE_CLEAR_PILLARS) {
    if (!SAGE_CLEAR_PILLAR_QUESTIONS[pillar]) deny('CLEAR pillar question missing')
    if (!SAGE_CLEAR_PILLAR_VOCABULARY_FR[pillar]) deny('CLEAR French pillar vocabulary missing')
  }
  if (SAGE_CLEAR_TIERS.length !== 4) deny('CLEAR tier rubric must remain four levels')
  if (SAGE_CLEAR_TIER_MINIMUM_PACKAGE[4].length < SAGE_CLEAR_TIER_MINIMUM_PACKAGE[3].length) {
    deny('Tier 4 package cannot be weaker than tier 3')
  }
}

export function parseUeMethodSpineFromSource(sourceText: string): {
  doctrineVersion: string
  phases: { id: string; ordinal: number; name: string }[]
} {
  const versionMatch = sourceText.match(/doctrineVersion:\s*'([^']+)'/)
  if (!versionMatch) invalidInput('UE method source does not declare doctrineVersion')
  const phases: { id: string; ordinal: number; name: string }[] = []
  const phaseBlock = /id:\s*'([^']+)',\s*ordinal:\s*(\d+),\s*name:\s*'([^']+)'/g
  let match: RegExpExecArray | null
  while ((match = phaseBlock.exec(sourceText)) !== null) {
    phases.push({ id: match[1], ordinal: Number(match[2]), name: match[3] })
  }
  if (phases.length !== 5) invalidInput('UE method source does not expose five readable phases')
  return { doctrineVersion: versionMatch[1], phases }
}
