// ─── @nzila/sage-core — CLEAR method objects ────────────────────────────────
// Five pillars, existing confidence rubric, and four sensitivity tiers.
// CLEAR is an evidence discipline. It does not add a score, band, ranking,
// or competing recognition system. Humans own the conclusion.

import { invalidInput, notFound } from './service-errors'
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
import type { SageInstitutionalActor } from './institutional-authority'

export const SAGE_CLEAR_PILLARS = [
  'continuity',
  'legitimacy',
  'evidence',
  'accountability',
  'readiness',
] as const
export type SageClearPillar = (typeof SAGE_CLEAR_PILLARS)[number]

export const SAGE_CLEAR_PILLAR_QUESTIONS: Record<SageClearPillar, string> = {
  continuity: 'Will critical institutional knowledge and service logic survive change?',
  legitimacy: 'Is the way this is done authorized, fair, and defensible?',
  evidence: 'Can the institution show its work, not just assert it?',
  accountability: 'Is it clear who owns the decision and how it can be reviewed?',
  readiness: 'Is the institution prepared to modernize without losing control?',
}

export const SAGE_CLEAR_CONFIDENCE_LEVELS = [
  'high',
  'moderate',
  'low',
  'insufficient',
] as const
export type SageClearConfidence = (typeof SAGE_CLEAR_CONFIDENCE_LEVELS)[number]

export const SAGE_CLEAR_RUBRIC_DIMENSIONS = [
  'provenance',
  'durability',
  'corroboration',
  'recency',
  'completeness',
  'decision_relevance',
  'sensitivity',
] as const
export type SageClearRubricDimension = (typeof SAGE_CLEAR_RUBRIC_DIMENSIONS)[number]

export const SAGE_CLEAR_TIERS = [1, 2, 3, 4] as const
export type SageClearTier = (typeof SAGE_CLEAR_TIERS)[number]

export const SAGE_CLEAR_TIER_LABELS: Record<SageClearTier, string> = {
  1: 'Level 1 — Low institutional sensitivity',
  2: 'Level 2 — Internal operational sensitivity',
  3: 'Level 3 — Public/client impact',
  4: 'Level 4 — Rights, eligibility, equity, privacy, legal, or high-trust impact',
}

export const SAGE_CLEAR_TIER_MINIMUM_PACKAGE: Record<SageClearTier, readonly string[]> = {
  1: ['institutional_question', 'accountable_owner', 'evidence_source', 'confidence_caveat'],
  2: [
    'institutional_question',
    'scope_and_exclusions',
    'service_or_process_owner',
    'evidence_source_register',
    'confidence_level',
    'uncertainty_and_next_evidence',
  ],
  3: [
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
  4: [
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
    'executive_sponsor',
    'mandatory_accountable_function_involvement',
    'automated_decision_trigger_screen',
    'conservative_interpretation',
  ],
}

export const SAGE_CLEAR_TIER_REVIEW_ROUTING: Record<SageClearTier, readonly string[]> = {
  1: ['owner_review'],
  2: ['service_owner', 'one_accountable_function'],
  3: ['program_or_service_owner', 'privacy', 'official_languages', 'accessibility'],
  4: [
    'executive_sponsor',
    'privacy_atip',
    'legal',
    'equity_gba_plus_accessibility_official_languages',
    'automated_decision_review',
  ],
}

export const SAGE_CLEAR_OUTPUT_KINDS = [
  'public_service_continuity_brief',
  'evidence_confidence_note',
  'implementation_traceability_map',
  'modernization_readiness_summary',
  'human_review_risk_register',
] as const
export type SageClearOutputKind = (typeof SAGE_CLEAR_OUTPUT_KINDS)[number]

export type SageClearRubricNote = {
  dimension: SageClearRubricDimension
  note: string
}

export type SageClearPillarFinding = {
  pillar: SageClearPillar
  statement: string
  confidence: SageClearConfidence
  rubric: readonly SageClearRubricNote[]
  uncertainty: string
}

export type SageClearQuestion = {
  questionId: string
  institutionId: string
  version: number
  institutionalQuestion: string
  scopeAndExclusions: string | null
  accountableOwnerId: string
  tier: SageClearTier
  requiredReviewFunctions: readonly string[]
  packageElements: readonly string[]
  pillarFindings: readonly SageClearPillarFinding[]
  sourceIds: readonly string[]
  draft: true
  adopted: false
  finalized: boolean
  humanReviewBoundary: string
  departmentOwnsConclusion: true
  bindsInstitution: false
  ociOcraOwnsRecognitionScore: true
  clearAddsScore: false
  aiTriggerFlagged: boolean
  inclusionTraceabilityFlags: readonly string[]
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export type SageClearQuestionInput = {
  questionId: string
  institutionId: string
  institutionalQuestion: string
  scopeAndExclusions?: string | null
  accountableOwnerId: string
  tier: SageClearTier
  packageElements?: readonly string[]
  sourceIds?: readonly string[]
  aiSupportsClientAffectingDecision?: boolean
  inclusionFlags?: readonly string[]
  createdAt: string
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

const HUMAN_REVIEW_BOUNDARY =
  'CLEAR organizes evidence for human review. It does not score, rank, certify, or bind the institution.'

export function assertClearCanon(value: unknown, context: string): void {
  assertNoClearScore(value, context)
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  if (record.clearAddsScore === true) {
    deny(`${context} must not add a CLEAR score`)
  }
  if (record.bindsInstitution === true) {
    deny(`${context} must not bind the institution`)
  }
  if ('ocraScore' in record || 'recognitionBand' in record) {
    deny(`${context} must not introduce a competing recognition score`)
  }
}

export function requireClearPillar(value: unknown): SageClearPillar {
  const text = requireText(value, 'pillar')
  if (!SAGE_CLEAR_PILLARS.includes(text as SageClearPillar)) {
    invalidInput('Unknown CLEAR pillar')
  }
  return text as SageClearPillar
}

export function requireClearConfidence(value: unknown): SageClearConfidence {
  const text = requireText(value, 'confidence')
  if (!SAGE_CLEAR_CONFIDENCE_LEVELS.includes(text as SageClearConfidence)) {
    invalidInput('Unknown CLEAR confidence level')
  }
  return text as SageClearConfidence
}

export function requireClearTier(value: unknown): SageClearTier {
  if (value !== 1 && value !== 2 && value !== 3 && value !== 4) {
    invalidInput('CLEAR sensitivity tier must be 1, 2, 3, or 4')
  }
  return value
}

export function missingMinimumPackage(tier: SageClearTier, present: readonly string[]): string[] {
  return SAGE_CLEAR_TIER_MINIMUM_PACKAGE[tier].filter((element) => !present.includes(element))
}

export class SageClearMethodService {
  private readonly questions = new Map<string, SageClearQuestion>()

  constructor(private readonly holds?: SageInstitutionalLegalHoldRegistry) {}

  openQuestion(actor: SageInstitutionalActor, input: SageClearQuestionInput): SageClearQuestion {
    assertFictionalMark(input)
    assertClearCanon(input, 'CLEAR question')
    if (actor.institutionId !== input.institutionId) {
      deny('Cross-institution CLEAR question refused')
    }
    parseUtcTimestamp(input.createdAt, 'createdAt')
    const questionId = requireFictionalId(input.questionId, 'questionId')
    if (this.questions.has(questionId)) invalidInput('CLEAR question identifier already exists')
    const tier = requireClearTier(input.tier)
    const stored: SageClearQuestion = {
      questionId,
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      version: 1,
      institutionalQuestion: requireText(input.institutionalQuestion, 'institutionalQuestion'),
      scopeAndExclusions: input.scopeAndExclusions ?? null,
      accountableOwnerId: requireFictionalId(input.accountableOwnerId, 'accountableOwnerId'),
      tier,
      requiredReviewFunctions: [...SAGE_CLEAR_TIER_REVIEW_ROUTING[tier]],
      packageElements: [...(input.packageElements ?? [])],
      pillarFindings: [],
      sourceIds: (input.sourceIds ?? []).map((id, i) => requireFictionalId(id, `sourceIds[${i}]`)),
      draft: true,
      adopted: false,
      finalized: false,
      humanReviewBoundary: HUMAN_REVIEW_BOUNDARY,
      departmentOwnsConclusion: true,
      bindsInstitution: false,
      ociOcraOwnsRecognitionScore: true,
      clearAddsScore: false,
      aiTriggerFlagged: input.aiSupportsClientAffectingDecision === true,
      inclusionTraceabilityFlags: [...(input.inclusionFlags ?? [])],
      fictional: true,
      fictionalLabel: SAGE_FICTIONAL_LABEL,
    }
    this.questions.set(questionId, stored)
    return cloneJson(stored)
  }

  recordPillarFinding(
    actor: SageInstitutionalActor,
    input: {
      questionId: string
      pillar: SageClearPillar
      statement: string
      confidence: SageClearConfidence
      rubric: readonly SageClearRubricNote[]
      uncertainty: string
    },
  ): SageClearQuestion {
    assertClearCanon(input, 'CLEAR pillar finding')
    const question = this.requireQuestion(actor.institutionId, input.questionId)
    if (question.finalized) deny('Finalized CLEAR package cannot accept a silent rewrite')
    const pillar = requireClearPillar(input.pillar)
    const confidence = requireClearConfidence(input.confidence)
    if (!input.rubric.length) invalidInput('CLEAR confidence requires rubric dimensions')
    for (const note of input.rubric) {
      if (!SAGE_CLEAR_RUBRIC_DIMENSIONS.includes(note.dimension)) {
        invalidInput('Unknown CLEAR rubric dimension')
      }
      requireText(note.note, 'rubric.note')
    }
    const finding: SageClearPillarFinding = {
      pillar,
      statement: requireText(input.statement, 'statement'),
      confidence,
      rubric: input.rubric.map((note) => ({
        dimension: note.dimension,
        note: requireText(note.note, 'rubric.note'),
      })),
      uncertainty: requireText(input.uncertainty, 'uncertainty'),
    }
    question.pillarFindings = [
      ...question.pillarFindings.filter((existing) => existing.pillar !== pillar),
      finding,
    ]
    return cloneJson(question)
  }

  /**
   * E11: escalating a question versions it, adds required independent functions,
   * and leaves the package unfinalized until the higher-tier package is complete.
   */
  escalateTier(
    actor: SageInstitutionalActor,
    input: { questionId: string; nextTier: SageClearTier; at: string },
  ): SageClearQuestion {
    parseUtcTimestamp(input.at, 'at')
    const question = this.requireQuestion(actor.institutionId, input.questionId)
    const nextTier = requireClearTier(input.nextTier)
    if (nextTier <= question.tier) {
      deny('CLEAR tier escalation must move upward; when in doubt, tier upward')
    }
    question.version += 1
    question.tier = nextTier
    question.requiredReviewFunctions = [...SAGE_CLEAR_TIER_REVIEW_ROUTING[nextTier]]
    question.finalized = false
    return cloneJson(question)
  }

  recordPackageElement(
    actor: SageInstitutionalActor,
    questionId: string,
    element: string,
  ): SageClearQuestion {
    const question = this.requireQuestion(actor.institutionId, questionId)
    if (question.finalized) deny('Finalized CLEAR package cannot accept a silent rewrite')
    const cleaned = requireText(element, 'packageElement')
    if (!question.packageElements.includes(cleaned)) {
      question.packageElements = [...question.packageElements, cleaned]
    }
    return cloneJson(question)
  }

  finalizePackage(actor: SageInstitutionalActor, questionId: string): SageClearQuestion {
    const question = this.requireQuestion(actor.institutionId, questionId)
    assertClearCanon(question, 'CLEAR package')
    const missing = missingMinimumPackage(question.tier, question.packageElements)
    if (missing.length) {
      deny(`CLEAR tier ${question.tier} package is incomplete: ${missing.join(', ')}`)
    }
    if (question.pillarFindings.length !== SAGE_CLEAR_PILLARS.length) {
      deny('CLEAR package requires findings for all five pillars')
    }
    if (question.tier >= 3 && question.requiredReviewFunctions.length === 0) {
      deny('Higher-tier CLEAR package requires independent review functions')
    }
    question.finalized = true
    return cloneJson(question)
  }

  destroy(institutionId: string, questionId: string): void {
    this.holds?.assertDestroyAllowed(institutionId, 'clear_question', questionId)
    this.requireQuestion(institutionId, questionId)
    this.questions.delete(questionId)
  }

  get(institutionId: string, questionId: string): SageClearQuestion {
    return cloneJson(this.requireQuestion(institutionId, questionId))
  }

  list(institutionId: string): SageClearQuestion[] {
    return [...this.questions.values()]
      .filter((question) => question.institutionId === institutionId)
      .map(cloneJson)
  }

  snapshot(): SageClearQuestion[] {
    return [...this.questions.values()].map(cloneJson)
  }

  restore(questions: readonly SageClearQuestion[]): void {
    this.questions.clear()
    for (const question of questions) this.questions.set(question.questionId, cloneJson(question))
  }

  private requireQuestion(institutionId: string, questionId: string): SageClearQuestion {
    const question = this.questions.get(questionId)
    if (!question) notFound('CLEAR question')
    if (question.institutionId !== institutionId) notFound('CLEAR question')
    return question
  }
}

export function clearQuestionHasRequiredFields(question: SageClearQuestion): boolean {
  return (
    SAGE_CLEAR_PILLARS.every((pillar) => typeof SAGE_CLEAR_PILLAR_QUESTIONS[pillar] === 'string') &&
    question.clearAddsScore === false &&
    question.bindsInstitution === false &&
    question.departmentOwnsConclusion === true &&
    question.ociOcraOwnsRecognitionScore === true
  )
}
