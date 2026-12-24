// ─── @nzila/sage-core — shared K1–K3 institutional helpers ───────────────────
// Additive, migration-free primitives for institutional authority and provenance.
// Fictional/synthetic fixtures only. Fail closed. No CLEAR score.

import { SageServiceError, forbidden, invalidInput } from './service-errors'

export const SAGE_FICTIONAL_LABEL = 'FICTIONAL' as const

export const SAGE_INSTITUTIONAL_ACTOR_KINDS = [
  'human',
  'system',
  'ai',
  'facilitator',
] as const
export type SageInstitutionalActorKind = (typeof SAGE_INSTITUTIONAL_ACTOR_KINDS)[number]

export const SAGE_APPLICATION_ROLE_SUBSTITUTES = [
  'platform_admin',
  'organization_admin',
  'tenant_admin',
  'workspace_owner',
] as const

export type SageInstitutionalRecordKind =
  | 'mandate'
  | 'source'
  | 'interpretive_claim'
  | 'custody_event'
  | 'decision'
  | 'accountability_chain'
  | 'clear_question'
  | 'institution_configuration'
  | 'export_package'
  | 'method_contract'

export type SageFictionalMark = {
  fictional: true
  fictionalLabel: typeof SAGE_FICTIONAL_LABEL
}

export function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    invalidInput(`${field} is required`)
  }
  return value.trim()
}

export function requireFictionalId(value: unknown, field: string): string {
  const id = requireText(value, field)
  if (!id.startsWith('SYN-')) {
    invalidInput(`${field} must be a fictional SYN- identifier`)
  }
  return id
}

export function parseUtcTimestamp(value: unknown, field: string): number {
  const text = requireText(value, field)
  const ms = Date.parse(text)
  if (!Number.isFinite(ms)) {
    invalidInput(`${field} must be a valid UTC timestamp`)
  }
  return ms
}

export function assertFictionalMark(record: { fictional?: unknown; fictionalLabel?: unknown }): void {
  if (record.fictional !== true || record.fictionalLabel !== SAGE_FICTIONAL_LABEL) {
    invalidInput('Institutional records in this module must be labelled fictional')
  }
}

const SCORE_KEYS = [
  'score',
  'clearScore',
  'clear_score',
  'band',
  'ranking',
  'leaderboard',
  'numericScore',
  'maturityBand',
  'compositeScore',
  'pillarScore',
  'recognitionScore',
] as const

/** CLEAR is not a scoring engine. Any score/band/ranking field fails closed. */
export function assertNoClearScore(value: unknown, context: string): void {
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  for (const key of SCORE_KEYS) {
    if (key in record && record[key] !== undefined && record[key] !== null) {
      throw new SageServiceError(
        'INVARIANT_VIOLATION',
        `${context} must not carry a CLEAR score, band, or ranking`,
      )
    }
  }
}

export function deny(message: string): never {
  forbidden(message)
}

export function cloneJson<T>(value: T): T {
  return structuredClone(value)
}
