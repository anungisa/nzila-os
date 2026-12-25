/**
 * Pure admission rules for governed matter acts. Given the matter's type, its recorded history, the act requested, the
 * caller's roster role and the organization's adopted `policy/governed-matters` instrument, decide whether the act may be
 * recorded, and which mandate kind and power a decision needs. Storage re-checks sequencing, party membership and audit.
 */
import { z } from 'zod'
import { actDefinition, COMMON_ACTS, DEFAULT_POLICY_GRIEVANCE_REMEDIES, MATTER_TYPES, RECORDERS, type MatterRole, type MatterTypeDefinition } from './definitions'

export const GOVERNED_MATTER_POLICY_KEY = 'governed-matters'
export const GOVERNED_MATTER_POLICY_SCHEMA = 'ue.governed-matters.v1'
const MANDATE_KINDS = ['supervisory', 'executive_office', 'governance_review'] as const

/** The decisions a policy may name for a type. One taken by several bodies is named once for each, as `<act>:<body>`. */
export const decisionNames = (type: MatterTypeDefinition): string[] =>
  Object.entries({ ...COMMON_ACTS, ...type.acts }).filter(([, d]) => d.decision).flatMap(([act, d]) => d.bodies?.names.map((body) => `${act}:${body}`) ?? [act])

const decisionAuthority = z.object({ mandateKind: z.enum(MANDATE_KINDS), power: z.string().regex(/^[a-z][a-z0-9_.:-]{1,99}$/) }).strict()

export const governedMatterPolicySchema = z
  .object({
    schema: z.literal(GOVERNED_MATTER_POLICY_SCHEMA),
    types: z.record(
      z.string(),
      z.object({
        decisions: z.record(z.string(), decisionAuthority),
        policyGrievanceRemedies: z.array(z.enum(['declaration', 'compensation', 'reinstatement', 'policy_change', 'other'])).min(1).optional(),
        /** Institutional numbers a type's rules read: notice days, quorum, resolution deadline days, appeal days. */
        parameters: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{1,40}$/), z.number().int().min(0).max(100000)).optional(),
      }).strict(),
    ),
  })
  .strict()
  .superRefine((policy, ctx) => {
    for (const [type, entry] of Object.entries(policy.types)) {
      const definition = MATTER_TYPES[type]
      if (!definition) {
        ctx.addIssue({ code: 'custom', path: ['types', type], message: `unknown matter type ${type}` })
        continue
      }
      const names = decisionNames(definition)
      for (const act of Object.keys(entry.decisions))
        if (!names.includes(act)) {
          const perBody = names.filter((name) => name.startsWith(`${act}:`))
          ctx.addIssue({ code: 'custom', path: ['types', type, 'decisions', act], message: perBody.length ? `${act} is decided by more than one body: name ${perBody.join(' and ')}` : `${act} is not a decision of ${type}` })
        }
      // Distinct authority domains: decisions the type separates may never be adopted under the same mandate kind.
      for (const group of definition.separatedDecisions ?? []) {
        const kinds = group.map((act) => entry.decisions[act]?.mandateKind).filter((kind) => typeof kind === 'string')
        if (new Set(kinds).size !== kinds.length)
          ctx.addIssue({ code: 'custom', path: ['types', type, 'decisions'], message: `${group.join(' and ')} must be decided under different mandate kinds` })
      }
      for (const group of definition.distinctAuthorities ?? []) {
        const authorities = group.map((act) => entry.decisions[act]).filter(Boolean).map((a) => `${a.mandateKind}/${a.power}`)
        if (new Set(authorities).size !== authorities.length)
          ctx.addIssue({ code: 'custom', path: ['types', type, 'decisions'], message: `${group.join(' and ')} must be decided under different mandates` })
      }
    }
  })
export type GovernedMatterPolicy = z.infer<typeof governedMatterPolicySchema>

/** An adopted policy as the rules read it. What a type's entry says unreadably confers nothing for that type; the others stand. */
export function readGovernedMatterPolicy(content: unknown): GovernedMatterPolicy | null {
  const whole = governedMatterPolicySchema.safeParse(content)
  if (whole.success) return whole.data
  const types = (content as { types?: unknown } | null)?.types
  if (!types || typeof types !== 'object') return null
  const readable = Object.entries(types).flatMap(([type, entry]) => {
    const alone = governedMatterPolicySchema.safeParse({ ...(content as object), types: { [type]: entry } })
    return alone.success ? Object.entries(alone.data.types) : []
  })
  return readable.length ? { schema: GOVERNED_MATTER_POLICY_SCHEMA, types: Object.fromEntries(readable) } : null
}

export interface RecordedAct {
  act: string
  revision: number
  payload: Record<string, unknown>
  recordedAt?: string
  recordedBy?: string
}

export type ActRefusal =
  | 'UNKNOWN_ACT'
  | 'MATTER_CLOSED'
  | 'OUT_OF_SEQUENCE'
  | 'EVIDENCE_REQUIRED'
  | 'HANDLER_REQUIRED'
  | 'ROLE_CANNOT_RECORD'
  | 'DECIDED_EARLIER'
  | 'INVALID_PAYLOAD'
  | 'DECISION_AUTHORITY_NOT_ADOPTED'
  | 'DECISION_MANDATE_REQUIRED'
  | 'REMEDY_NOT_PERMITTED'
  | 'NOT_REOPENABLE'
  | 'PRECONDITION_FAILED'

export type ActAdmission =
  | { ok: true; payload: Record<string, unknown>; decision: { mandateKind: string; power: string } | null }
  | { ok: false; refusal: ActRefusal; detail?: string; detailFr?: string }

export function isClosed(history: readonly RecordedAct[], type: MatterTypeDefinition): boolean {
  for (let i = history.length - 1; i >= 0; i--) {
    const act = history[i].act
    if (act === 'reopened') return false
    if (actDefinition(type, act)?.terminal) return true
  }
  return false
}

/** The current roster derived from the act log (the opener's own first entry is the `opened` act's `openerRole`). */
export function rosterOf(history: readonly RecordedAct[]): Map<string, string> {
  const roster = new Map<string, string>()
  for (const entry of history) {
    if (entry.act === 'opened' && typeof entry.payload.openedBy === 'string' && typeof entry.payload.openerRole === 'string')
      roster.set(entry.payload.openedBy, entry.payload.openerRole)
    if (entry.act === 'party_granted') roster.set(String(entry.payload.principalUserId), String(entry.payload.role))
    if (entry.act === 'party_revoked') roster.delete(String(entry.payload.principalUserId))
  }
  return roster
}

/** Whether a roster role may record this act. A decision is open to whoever holds its mandate; the store asks for that. */
export function mayRecord(type: MatterTypeDefinition, act: string, role: string | null, isOpener: boolean): boolean {
  const definition = actDefinition(type, act)
  if (!definition) return false
  if (definition.handlerOnly) return role === 'handler' || (isOpener && act.startsWith('party_'))
  return Boolean(definition.decision) || (definition.recordedBy ?? RECORDERS).includes(role as MatterRole)
}

export function admitAct(input: {
  type: MatterTypeDefinition
  history: readonly RecordedAct[]
  act: string
  payload: unknown
  evidenceRef: string | null
  actorRole: string | null
  actorIsOpener: boolean
  actorUserId: string
  decisionMandateId: string | null
  policy: GovernedMatterPolicy | null
  openingPayload: Record<string, unknown>
  now?: Date
}): ActAdmission {
  const { type, history, act } = input
  const definition = actDefinition(type, act)
  if (!definition || act === 'opened') return { ok: false, refusal: 'UNKNOWN_ACT' }
  const closed = isClosed(history, type)
  if (act === 'reopened') {
    if (!closed) return { ok: false, refusal: 'NOT_REOPENABLE' }
  } else if (closed) return { ok: false, refusal: 'MATTER_CLOSED' }
  if (definition.after?.length && !history.some((entry) => definition.after!.includes(entry.act)))
    return { ok: false, refusal: 'OUT_OF_SEQUENCE', detail: `requires ${definition.after.join(' or ')}` }
  if (!mayRecord(type, act, input.actorRole, input.actorIsOpener))
    return { ok: false, refusal: definition.handlerOnly ? 'HANDLER_REQUIRED' : 'ROLE_CANNOT_RECORD' }
  if (definition.evidenceRequired && !input.evidenceRef) return { ok: false, refusal: 'EVIDENCE_REQUIRED' }
  const parsed = definition.payload.safeParse(input.payload ?? {})
  if (!parsed.success) return { ok: false, refusal: 'INVALID_PAYLOAD', detail: parsed.error.issues.map((i) => i.message).join('; ') }
  const payload = parsed.data as Record<string, unknown>
  if (type.key === 'final_binding_decision' && act === 'decision_recorded' && input.openingPayload.grievanceKind === 'policy') {
    const permitted = input.policy?.types[type.key]?.policyGrievanceRemedies ?? DEFAULT_POLICY_GRIEVANCE_REMEDIES
    const refused = (payload.remedies as string[]).filter((remedy) => !permitted.includes(remedy))
    if (refused.length) return { ok: false, refusal: 'REMEDY_NOT_PERMITTED', detail: refused.join(', ') }
  }
  const failed = definition.check?.({
    history, payload, opening: input.openingPayload, parameters: input.policy?.types[type.key]?.parameters ?? {}, now: input.now ?? new Date(),
  })
  if (failed) return { ok: false, refusal: 'PRECONDITION_FAILED', detail: failed[0], detailFr: failed[1] }
  if (!definition.decision) return { ok: true, payload, decision: null }
  const authority = input.policy?.types[type.key]?.decisions[definition.bodies ? `${act}:${String(payload[definition.bodies.field])}` : act]
  if (!authority) return { ok: false, refusal: 'DECISION_AUTHORITY_NOT_ADOPTED' }
  if (!input.decisionMandateId) return { ok: false, refusal: 'DECISION_MANDATE_REQUIRED' }
  if (history.some((entry) => definition.independentOf?.includes(entry.act) && entry.recordedBy === input.actorUserId))
    return { ok: false, refusal: 'DECIDED_EARLIER' }
  return { ok: true, payload, decision: authority }
}
