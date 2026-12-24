/** Browser model of the voting administration screen: what the session, voter list and results routes answer, and how the forms become their bodies. */
import { z } from 'zod'
import { authorityRequest, field, optionalField, post } from '@/lib/governance/authority-client'
import { zonedInstant } from '@/lib/time/zoned-instant'
import { sessionGovernanceSchema, type DecisionOutcome } from './decision-rule'
import { externalResultSchema, externalVoteRecordInput } from './external-vote-contract'
import { VOTING_MEETING_TYPES, VOTING_SESSION_TYPES } from './session-input'

const Session = z.object({
  id: z.guid(),
  title: z.string(),
  type: z.string(),
  meetingType: z.string().nullish(),
  status: z.enum(['draft', 'active', 'paused', 'closed', 'cancelled']),
  requiresQuorum: z.boolean().nullable(),
  quorumThreshold: z.number().nullable(),
  totalEligibleVoters: z.number().nullable(),
  settings: z.unknown(),
  externalResultRecorded: z.boolean(),
})
export type SessionDisplay = z.infer<typeof Session>
const SessionPage = z.object({ sessions: z.array(Session), total: z.number().int() })

const VoterList = z.object({
  counts: z.object({ undecided: z.number().int(), eligible: z.number().int(), not_eligible: z.number().int() }),
  state: z.enum(['undecided', 'eligible', 'not_eligible']),
  page: z.number().int(),
  pageSize: z.number().int(),
  entries: z.array(z.object({ memberId: z.string(), name: z.string().nullable(), state: z.string(), reasons: z.array(z.string()), decidedBy: z.string().nullable() })),
})
export type VoterListDisplay = z.infer<typeof VoterList>

const Result = z.object({
  resultsWithheld: z.boolean(),
  certification: z.enum(['NOT_CERTIFIED', 'EXTERNALLY_CERTIFIED_RECORDED']),
  externalResult: externalResultSchema.optional(),
  decision: z.object({ outcome: z.string(), leadingOptionId: z.string().nullable(), quorumMet: z.boolean() }).optional(),
})
export type ResultDisplay = z.infer<typeof Result>
export type { DecisionOutcome }

const PAGE = 50
const MOST_PAGES = 40

export async function readSessions(signal: AbortSignal): Promise<SessionDisplay[]> {
  const all: SessionDisplay[] = []
  for (let page = 1; page <= MOST_PAGES; page += 1) {
    const { sessions, total } = await authorityRequest(`/api/voting/sessions?page=${page}&limit=${PAGE}`, SessionPage, signal)
    all.push(...sessions)
    if (all.length >= total || sessions.length === 0) return all
  }
  return all
}
export const readVoters = (id: string, state: string, page: number, signal: AbortSignal) =>
  authorityRequest(`/api/voting/sessions/${id}/eligibility?state=${state}&page=${page}`, VoterList, signal)
export const readResult = (id: string, signal: AbortSignal) => authorityRequest(`/api/voting/sessions/${id}/results`, Result, signal)

export const governanceOf = (session: SessionDisplay) => {
  const parsed = sessionGovernanceSchema.safeParse(session.settings ?? {})
  return parsed.success ? parsed.data : null
}
export const isSecretByRule = (type: string) => type === 'ratification' || type === 'strike_authorization'

/** A time the form cannot read stops the submission: nothing is sent with a guessed instant. */
export class UnreadableTime extends Error {}
const instant = (form: FormData, name: string, zone: string, required: boolean) => {
  const typed = field(form, name)
  if (!typed && !required) return undefined
  const at = zonedInstant(typed, zone)
  if (!at) throw new UnreadableTime(name)
  return at
}
const whole = (form: FormData, name: string) => Number(field(form, name))
const lines = (text: string) => [...new Set(text.split(/[\n,;]/).map((line) => line.trim()).filter(Boolean))]

export async function createDraft(form: FormData, signal: AbortSignal): Promise<string> {
  const type = z.enum(VOTING_SESSION_TYPES).parse(field(form, 'type'))
  const zone = field(form, 'timeZone')
  const quorum = form.has('requiresQuorum')
  const created = await authorityRequest('/api/voting/sessions', z.object({ id: z.guid() }), signal, post({
    title: field(form, 'title'),
    description: optionalField(form, 'description'),
    type,
    meetingType: z.enum(VOTING_MEETING_TYPES).parse(field(form, 'meetingType')),
    startTime: instant(form, 'startTime', zone, false),
    endTime: instant(form, 'endTime', zone, false),
    allowAnonymous: isSecretByRule(type) || form.has('secret'),
    requiresQuorum: quorum,
    ...(quorum ? { quorumThreshold: whole(form, 'quorumThreshold') } : {}),
    governance: sessionGovernanceSchema.parse({
      decisionRule: {
        base: field(form, 'base'), numerator: whole(form, 'numerator'), denominator: whole(form, 'denominator'),
        comparison: field(form, 'comparison'), sourceInstrument: field(form, 'sourceInstrument'),
      },
      conduct: {
        method: 'external', timeZone: zone, appealWindowDays: whole(form, 'appealWindowDays'), tieRule: field(form, 'tieRule'), acclamationWhenUnopposed: form.has('acclamation'),
      },
    }),
  }))
  return created.id
}

export const takeSnapshot = (session: SessionDisplay, form: FormData, zone: string, attendance: number, signal: AbortSignal) =>
  authorityRequest(`/api/voting/sessions/${session.id}/eligibility`, z.object({ eligible: z.number().int(), notEligible: z.number().int(), requiresReview: z.number().int() }), signal, post({
    cutoffAt: instant(form, 'cutoffAt', zone, true),
    right: isSecretByRule(session.type) ? 'strike_ratification_vote' : field(form, 'right'),
    unitIds: form.getAll('unitIds').map(String),
    excludeUnitIds: form.getAll('excludeUnitIds').map(String),
    attestations: Array.from({ length: attendance }, (_, i) => ({
      name: field(form, `a${i}.name`), heldAt: instant(form, `a${i}.heldAt`, zone, true), evidenceRef: field(form, `a${i}.evidenceRef`), membershipNumbers: lines(field(form, `a${i}.numbers`)),
    })),
  }))

export const decideVoter = (sessionId: string, memberId: string, form: FormData, signal: AbortSignal) =>
  authorityRequest(`/api/voting/sessions/${sessionId}/eligibility`, z.object({ memberId: z.string(), state: z.string() }), signal, {
    ...post({ memberId, eligible: field(form, 'eligible') === 'yes', basis: field(form, 'basis'), evidenceRef: field(form, 'evidenceRef'), reason: field(form, 'reason') }),
    method: 'PATCH',
  })

export const cancelSession = (id: string, signal: AbortSignal) =>
  authorityRequest(`/api/voting/sessions/${id}`, z.object({ status: z.literal('cancelled') }), signal, { ...post({ status: 'cancelled' }), method: 'PATCH' })

export const recordResult = (id: string, form: FormData, zone: string, options: number, signal: AbortSignal) =>
  authorityRequest(`/api/voting/sessions/${id}/external-result`, z.object({ status: z.literal('closed') }), signal, post(externalVoteRecordInput.parse({
    provider: field(form, 'provider'), reference: field(form, 'reference'), certifiedBy: field(form, 'certifiedBy'), certifiedAt: instant(form, 'certifiedAt', zone, true),
    eligibleVoters: whole(form, 'eligibleVoters'), spoiledBallots: whole(form, 'spoiledBallots'), evidenceRef: field(form, 'evidenceRef'),
    options: Array.from({ length: options }, (_, i) => ({ label: field(form, `o${i}.label`), votes: whole(form, `o${i}.votes`) })),
  })))
