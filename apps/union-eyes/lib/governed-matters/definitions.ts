/**
 * Governed matter types: typed confidential matters kept apart from employer grievances, each an append-only sequence of
 * acts. A type fixes which acts exist, what each records, the order they may follow, which need linked evidence and which
 * are DECISIONS. Who may decide is never fixed here: the organization's adopted `policy/governed-matters` instrument names
 * the mandate kind and power for each decision, and with no adopted entry the decision is refused. Institution-specific
 * procedure (forums, offices, periods) is configuration, not code.
 */
import { z } from 'zod'

const ref = z.string().trim().min(1).max(200)
const text = z.string().trim().min(3).max(4000)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a calendar day (YYYY-MM-DD)').refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, 'must be an actual calendar day')
const none = z.object({}).strict()
const count = z.string().regex(/^\d{1,6}$/, 'must be a whole number')
const instant = z.string().refine((v) => !Number.isNaN(new Date(v).getTime()), 'must be a date and time')
const member = z.string().trim().min(1).max(255)
const DAY_MS = 86_400_000
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
const needs = (ctx: ActContext, name: string): number | Words =>
  typeof ctx.parameters[name] === 'number' ? ctx.parameters[name] : [`the organization has not adopted ${name}`, `l’organisation n’a pas adopté ${name}`]
const recorded = (ctx: ActContext, act: string) => ctx.history.filter((h) => h.act === act)
const lastIndex = (ctx: ActContext, act: string) => ctx.history.map((h) => h.act).lastIndexOf(act)
/** A step that depends on how the earlier one was DECIDED, not merely that it was: the newest decision must be the favourable one. */
const onlyAfter = (act: string, outcome: string, refusal: Words) => (ctx: ActContext): Words | null =>
  recorded(ctx, act).at(-1)?.payload.outcome === outcome ? null : refusal
/** Closing ends every right of appeal, so it waits for the adopted appeal period unless the last appeal there is has been decided. */
const appealsExhausted = (ctx: ActContext): Words | null => {
  if (openAppeal(ctx)) return noOpenAppeal(ctx)
  const last = ctx.history.findLast((h) => h.act === 'decided' || h.act === 'appeal_decided')
  if (last?.act === 'appeal_decided' && last.payload.forum !== 'board') return null
  const period = needs(ctx, 'appealDays')
  if (typeof period !== 'number') return period
  return ctx.now.getTime() - Date.parse(last?.recordedAt ?? '') >= period * DAY_MS ? null
    : ['the appeal period has not ended: the matter closes after it, or once an appeal is decided', 'le délai d’appel n’est pas expiré : le dossier se ferme après ce délai, ou une fois l’appel tranché']
}
/** The appeal still waiting for its decision, if any. */
const openAppeal = (ctx: ActContext) => (lastIndex(ctx, 'appealed') > lastIndex(ctx, 'appeal_decided') ? recorded(ctx, 'appealed').at(-1)! : null)
/** One decision per opening: after it, the way to change the result is an appeal, or a decision to reopen. */
const decidedOnce = (ctx: ActContext): Words | null =>
  lastIndex(ctx, 'decided') > lastIndex(ctx, 'reopened') ? ['this matter is already decided: appeal the decision or reopen the matter', 'ce dossier est déjà tranché : portez la décision en appel ou rouvrez le dossier'] : null
const noOpenAppeal = (ctx: ActContext): Words | null => (openAppeal(ctx) ? ['an appeal is still waiting for its decision', 'un appel est toujours en attente de décision'] : null)
export const isTimeZone = (value: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat('en-CA', { timeZone: value }))
  } catch {
    return false
  }
}

export const MATTER_ROLES = ['handler', 'body_member', 'subject', 'representative', 'observer'] as const
export type MatterRole = (typeof MATTER_ROLES)[number]
/** Who records a step unless it says otherwise: those who handle the matter or sit on its body. An observer reads. */
export const RECORDERS: readonly MatterRole[] = ['handler', 'body_member']
const APPELLANTS: readonly MatterRole[] = ['subject', 'representative', 'handler']
const EVERY_PARTY: readonly MatterRole[] = ['handler', 'body_member', 'subject', 'representative']

/** A refusal in English and in French: what failed, as the person recording the act reads it. */
export type Words = readonly [en: string, fr: string]

export interface ActDefinition {
  payload: z.ZodTypeAny
  /** Acts of which at least one must already be recorded. Empty: allowed right after opening. */
  after?: readonly string[]
  /** A decision: needs the adopted decision authority and a named, effective mandate of the decider. */
  decision?: boolean
  evidenceRequired?: boolean
  /** Ends the matter: nothing but `reopened` may follow. */
  terminal?: boolean
  /** Only a designated handler (party role) may record it. */
  handlerOnly?: boolean
  /** The roster roles that may record a step that is not a decision; a decision is admitted by its mandate. Absent: RECORDERS. */
  recordedBy?: readonly MatterRole[]
  /** Acts whose author may not record this one: whoever decided does not hear the appeal. */
  independentOf?: readonly string[]
  /** One decision taken by several bodies, each under its own adopted authority: the policy names `<act>:<body>`. */
  bodies?: { field: string; names: readonly string[] }
  /** A type-specific rule over the history, the opening and the organization's adopted parameters; a refusal names what failed. */
  check?: (ctx: ActContext) => Words | null
}

export interface ActContext {
  history: readonly { act: string; payload: Record<string, unknown>; recordedAt?: string }[]
  payload: Record<string, unknown>
  opening: Record<string, unknown>
  /** The adopted numeric parameters of this matter type (notice days, quorum, deadlines). Missing: the rule refuses. */
  parameters: Readonly<Record<string, number>>
  now: Date
}

export interface MatterTypeDefinition {
  key: string
  requirement: string
  label: { en: string; fr: string }
  /** The opener's own first roster entry: the person handling it, or the member it concerns opening their own request. */
  openerRole: 'handler' | 'subject'
  subjectRequired: boolean
  /** The subject's roster role cannot be revoked: what the matter does to them stays visible to them, and to checks run as them. */
  subjectPermanent?: boolean
  /** Groups of decisions belonging to distinct authority domains: the adopted policy must name a different mandate kind for each. */
  separatedDecisions?: readonly (readonly string[])[]
  /** Decisions, as the policy names them, that may share a mandate kind but never the same kind and power. */
  distinctAuthorities?: readonly (readonly string[])[]
  /** Fields of the opening that only these roles read; every other party is told that something is withheld. */
  restrictedOpening?: { fields: readonly string[]; readers: readonly MatterRole[] }
  opening: z.ZodTypeAny
  acts: Readonly<Record<string, ActDefinition>>
}

function termEnded(ctx: ActContext): Words | null {
  return ctx.now.toISOString().slice(0, 10) > String(ctx.opening.termEndsDay) ? ['the committee term has ended: its powers ended with it', 'le mandat du comité est terminé : ses pouvoirs ont pris fin avec lui'] : null
}
function resultAt(ctx: ActContext): number {
  const entry = [...ctx.history].reverse().find((h) => h.act === 'result_recorded')
  return entry?.recordedAt ? Date.parse(entry.recordedAt) : Number.NaN
}

const decided = (after: readonly string[], outcome: z.ZodTypeAny): ActDefinition => ({
  payload: z.object({ outcome, reasons: text }).strict(),
  after,
  decision: true,
})

const TYPES: MatterTypeDefinition[] = [
  {
    key: 'jurisdiction_dispute',
    requirement: 'UEQ-GOV-02',
    label: { en: 'Jurisdiction dispute', fr: 'Conflit de compétence' },
    openerRole: 'handler',
    subjectRequired: false,
    // Those who decided a dispute never hear its appeal.
    separatedDecisions: [['decided', 'appeal_decided:board'], ['decided', 'appeal_decided:convention']],
    distinctAuthorities: [['appeal_decided:board', 'appeal_decided:convention']],
    opening: z.object({ claimantComponentRef: ref, respondentComponentRef: ref, summary: text }).strict(),
    acts: {
      decided: { ...decided([], z.enum(['claimant', 'respondent', 'shared', 'dismissed'])), check: decidedOnce },
      appealed: {
        payload: z.object({ forum: z.enum(['board', 'convention']), grounds: text }).strict(),
        after: ['decided'],
        recordedBy: APPELLANTS,
        // The board hears the first appeal and convention the second; convention's decision is final.
        check: (ctx) => {
          if (openAppeal(ctx)) return noOpenAppeal(ctx)
          const heard = ctx.history.slice(lastIndex(ctx, 'decided')).filter((h) => h.act === 'appeal_decided').map((h) => h.payload.forum)
          if (heard.includes('convention')) return ['convention has decided this dispute: its decision is final', 'le congrès a tranché ce conflit : sa décision est définitive']
          if (ctx.payload.forum === 'convention') return heard.includes('board') ? null : ['the board hears an appeal before convention does', 'le conseil entend un appel avant le congrès']
          return heard.includes('board') ? ['the board has already decided this appeal: the next appeal goes to convention', 'le conseil a déjà tranché cet appel : le prochain appel est porté au congrès'] : null
        },
      },
      appeal_decided: {
        payload: z.object({ forum: z.enum(['board', 'convention']), outcome: z.enum(['upheld', 'varied', 'overturned']), reasons: text }).strict(),
        after: ['appealed'],
        decision: true,
        bodies: { field: 'forum', names: ['board', 'convention'] },
        independentOf: ['decided', 'appeal_decided'],
        check: (ctx) => {
          const appeal = openAppeal(ctx)
          if (!appeal) return ['no appeal is waiting for a decision', 'aucun appel n’est en attente de décision']
          return appeal.payload.forum === ctx.payload.forum ? null : ['the forum the appeal was made to decides it', 'l’instance saisie de l’appel est celle qui le tranche']
        },
      },
      closed: { payload: z.object({ finalDisposition: text }).strict(), after: ['decided'], terminal: true, check: appealsExhausted },
    },
  },
  {
    key: 'internal_discipline',
    requirement: 'UEQ-GOV-06',
    label: { en: 'Internal membership discipline', fr: 'Discipline interne des membres' },
    openerRole: 'handler',
    subjectRequired: true,
    opening: z.object({ charges: text, constitutionalRefs: z.array(ref).min(1).max(20) }).strict(),
    acts: {
      hearing_scheduled: { payload: z.object({ hearingDay: day, bodyRef: ref }).strict() },
      hearing_held: { payload: z.object({ summary: text }).strict(), after: ['hearing_scheduled'], evidenceRequired: true },
      decided: { ...decided(['hearing_held'], z.enum(['dismissed', 'reprimand', 'suspension', 'expulsion', 'other'])), check: decidedOnce },
      appealed: { payload: z.object({ grounds: text }).strict(), after: ['decided'], recordedBy: APPELLANTS, check: noOpenAppeal },
      appeal_decided: {
        ...decided(['appealed'], z.enum(['upheld', 'varied', 'overturned'])),
        independentOf: ['decided', 'appeal_decided'],
        check: (ctx) => (openAppeal(ctx) ? null : ['no appeal is waiting for a decision', 'aucun appel n’est en attente de décision']),
      },
      closed: { payload: z.object({ finalDisposition: text }).strict(), after: ['decided'], terminal: true, check: appealsExhausted },
    },
  },
  {
    key: 'release_from_duty',
    requirement: 'UEQ-GOV-15',
    label: { en: 'Release from duty (union leave)', fr: 'Libération syndicale' },
    openerRole: 'subject',
    subjectRequired: true,
    opening: z.object({ fromDay: day, toDay: day, purpose: text, policyRef: ref }).strict()
      .refine((v) => v.toDay >= v.fromDay, 'the release must end on or after its first day'),
    acts: {
      decided: decided([], z.enum(['approved', 'refused'])),
      evidence_recorded: { payload: z.object({ description: text }).strict(), after: ['decided'], evidenceRequired: true, recordedBy: EVERY_PARTY },
      closed: { payload: none, after: ['decided'], terminal: true, recordedBy: EVERY_PARTY },
    },
  },
  {
    key: 'essential_services_agreement',
    requirement: 'UEQ-SVC-01',
    label: { en: 'Essential services agreement', fr: 'Entente sur les services essentiels' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ bargainingUnitRef: ref, employerRef: ref, summary: text }).strict(),
    acts: {
      committee_appointed: { payload: z.object({ members: z.array(ref).min(1).max(50) }).strict() },
      constituency_recorded: { payload: z.object({ worksites: z.array(ref).min(1).max(500) }).strict(), after: ['committee_appointed'] },
      consultation_recorded: { payload: z.object({ summary: text }).strict(), after: ['constituency_recorded'], evidenceRequired: true },
      negotiation_recorded: { payload: z.object({ summary: text, draftVersionRef: ref }).strict(), after: ['consultation_recorded'] },
      national_review_decided: decided(['negotiation_recorded'], z.enum(['endorsed', 'returned'])),
      ratification_received: {
        payload: z.object({ receivedDay: day }).strict(),
        after: ['national_review_decided'],
        evidenceRequired: true,
        check: onlyAfter('national_review_decided', 'endorsed', ['the national review returned this agreement: it must be endorsed first', 'l’examen national a renvoyé cette entente : elle doit d’abord être approuvée']),
      },
      version_effective: {
        payload: z.object({ agreementVersionRef: ref, effectiveDay: day }).strict(),
        after: ['ratification_received'],
        decision: true,
        terminal: true,
        check: (ctx) => lastIndex(ctx, 'ratification_received') > lastIndex(ctx, 'national_review_decided')
          ? null : ['the newest national review has no ratification receipt', 'le plus récent examen national n’a pas d’accusé de ratification'],
      },
    },
  },
  {
    key: 'workforce_adjustment',
    requirement: 'UEQ-SVC-02',
    label: { en: 'Workforce adjustment', fr: 'Réaménagement des effectifs' },
    openerRole: 'handler',
    subjectRequired: true,
    opening: z.object({ cohortRef: ref, agreementVersionRef: ref, summary: text }).strict(),
    acts: {
      options_recorded: { payload: z.object({ options: z.array(ref).min(1).max(20) }).strict() },
      deadline_set: { payload: z.object({ deadlineDay: day, purpose: text }).strict(), after: ['options_recorded'] },
      choice_recorded: { payload: z.object({ option: ref }).strict(), after: ['options_recorded'], evidenceRequired: true, recordedBy: EVERY_PARTY },
      decided: decided(['options_recorded'], z.enum(['confirmed', 'varied', 'refused'])),
      closed: { payload: none, after: ['decided'], terminal: true },
    },
  },
  {
    key: 'staffing_recourse',
    requirement: 'UEQ-SVC-05',
    label: { en: 'Staffing or classification recourse', fr: 'Recours en dotation ou en classification' },
    openerRole: 'handler',
    subjectRequired: true,
    opening: z.object({ recourseKind: z.enum(['staffing', 'classification']), deadlineDay: day, summary: text }).strict(),
    acts: {
      referred: { payload: z.object({ forumRef: ref, referenceRef: ref }).strict(), evidenceRequired: true },
      decided: decided([], z.enum(['upheld', 'dismissed', 'withdrawn'])),
      closed: { payload: none, after: ['decided'], terminal: true },
    },
  },
  {
    key: 'access_request',
    requirement: 'UEQ-SVC-06',
    label: { en: 'Member-authorized access request', fr: 'Demande d’accès autorisée par le membre' },
    openerRole: 'handler',
    subjectRequired: true,
    opening: z.object({ institutionRef: ref, purpose: text }).strict(),
    acts: {
      authorization_recorded: { payload: z.object({ scope: text }).strict(), evidenceRequired: true, recordedBy: EVERY_PARTY },
      request_sent: { payload: z.object({ sentDay: day }).strict(), after: ['authorization_recorded'] },
      material_received: {
        payload: z.object({ receivedDay: day, retentionRule: z.enum(['until_matter_closed', 'fixed_period']), retainUntilDay: day.nullable() }).strict()
          .refine((v) => (v.retentionRule === 'fixed_period') === (v.retainUntilDay !== null), 'a fixed retention period names its last day'),
        after: ['request_sent'],
        evidenceRequired: true,
      },
      material_disposed: { payload: z.object({ disposedDay: day }).strict(), after: ['material_received'], evidenceRequired: true },
      closed: { payload: none, after: ['authorization_recorded'], terminal: true },
    },
  },
  {
    key: 'restricted_investigation',
    requirement: 'UEQ-SVC-07',
    label: { en: 'Restricted disciplinary investigation', fr: 'Enquête disciplinaire restreinte' },
    openerRole: 'handler',
    subjectRequired: true,
    opening: z.object({ summary: text, employerRef: ref }).strict(),
    acts: {
      material_received: {
        payload: z.object({ classification: z.enum(['unclassified', 'protected', 'classified']), description: text }).strict(),
        evidenceRequired: true,
        handlerOnly: true,
      },
      findings_recorded: { payload: z.object({ summary: text }).strict(), handlerOnly: true },
      decided: decided(['findings_recorded'], z.enum(['no_action', 'represented', 'referred'])),
      closed: { payload: none, after: ['decided'], terminal: true },
    },
  },
  {
    key: 'accommodation',
    requirement: 'UEQ-SVC-08',
    label: { en: 'Accommodation', fr: 'Mesures d’adaptation' },
    openerRole: 'handler',
    subjectRequired: true,
    restrictedOpening: { fields: ['restrictedMedicalDetail'], readers: ['handler', 'representative', 'subject'] },
    opening: z.object({ needSummary: text, restrictedMedicalDetail: z.string().trim().max(4000).nullable() }).strict(),
    acts: {
      employer_response_recorded: { payload: z.object({ summary: text }).strict(), evidenceRequired: true },
      decided: decided([], z.enum(['accommodated', 'partially_accommodated', 'refused', 'withdrawn'])),
      closed: { payload: none, after: ['decided'], terminal: true },
    },
  },
  {
    key: 'human_rights_notice',
    requirement: 'UEQ-FED-07',
    label: { en: 'Statutory human-rights notice', fr: 'Avis légal relatif aux droits de la personne' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ recipientRef: ref, statuteRef: ref, relatedMatterRef: ref.nullable() }).strict(),
    acts: {
      notice_served: { payload: z.object({ servedDay: day, method: ref }).strict(), evidenceRequired: true },
      notice_filed: { payload: z.object({ filedDay: day, forumRef: ref }).strict(), after: ['notice_served'], evidenceRequired: true, terminal: true },
    },
  },
  {
    key: 'final_binding_decision',
    requirement: 'UEQ-FED-10',
    label: { en: 'Final binding decision', fr: 'Décision définitive et exécutoire' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ grievanceKind: z.enum(['individual', 'group', 'policy']), grievanceRef: ref, forumRef: ref }).strict(),
    acts: {
      decision_recorded: {
        payload: z.object({
          decisionDay: day,
          decisionMakerRef: ref,
          remedies: z.array(z.enum(['declaration', 'compensation', 'reinstatement', 'policy_change', 'other'])).min(1).max(5),
          summary: text,
        }).strict(),
        decision: true,
        evidenceRequired: true,
        terminal: true,
      },
    },
  },
  {
    key: 'parent_referral',
    requirement: 'UEQ-AFP-01',
    label: { en: 'Referral to the affiliated parent', fr: 'Renvoi à l’organisation affiliée' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ parentRef: ref, caseRef: ref, summary: text }).strict(),
    acts: {
      exhaustion_recorded: { payload: z.object({ internalStepsRef: ref, summary: text }).strict(), evidenceRequired: true },
      consultation_recorded: { payload: z.object({ summary: text }).strict(), after: ['exhaustion_recorded'] },
      release_consented: { payload: z.object({ releasedMaterialRef: ref }).strict(), after: ['consultation_recorded'], evidenceRequired: true },
      referred: decided(['release_consented'], z.enum(['referred', 'not_referred'])),
      receipt_recorded: {
        payload: z.object({ receivedDay: day }).strict(),
        after: ['referred'],
        evidenceRequired: true,
        terminal: true,
        check: onlyAfter('referred', 'referred', ['the matter was not referred: there is nothing for the parent to receive', 'le dossier n’a pas été renvoyé : l’organisation affiliée n’a rien à recevoir']),
      },
      closed: {
        payload: none,
        after: ['referred'],
        terminal: true,
        check: onlyAfter('referred', 'not_referred', ['a referral that was made ends with the parent’s receipt', 'un renvoi effectué se termine par l’accusé de réception de l’organisation affiliée']),
      },
    },
  },
  {
    key: 'delegated_adjudication_exception',
    requirement: 'UEQ-AFP-02',
    label: { en: 'Delegated adjudication exception', fr: 'Exception d’arbitrage déléguée' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ parentRef: ref, caseRef: ref, scope: text }).strict(),
    acts: {
      exception_decided: decided([], z.enum(['approved', 'refused'])),
      grant_recorded: {
        payload: z.object({ externalGrantRef: ref, expiresDay: day }).strict(),
        after: ['exception_decided'],
        evidenceRequired: true,
        check: onlyAfter('exception_decided', 'approved', ['the exception was refused: no access is granted under it', 'l’exception a été refusée : elle n’ouvre aucun accès']),
      },
      receipt_recorded: {
        payload: z.object({ receivedDay: day }).strict(),
        after: ['grant_recorded'],
        evidenceRequired: true,
        terminal: true,
        check: (ctx) => lastIndex(ctx, 'grant_recorded') > lastIndex(ctx, 'exception_decided') ? null : ['the newest decision has no grant', 'la plus récente décision n’a donné lieu à aucun octroi'],
      },
      closed: {
        payload: none,
        after: ['exception_decided'],
        terminal: true,
        check: onlyAfter('exception_decided', 'refused', ['an approved exception ends with the parent’s receipt', 'une exception approuvée se termine par l’accusé de réception de l’organisation affiliée']),
      },
    },
  },
  {
    key: 'general_meeting',
    requirement: 'UEQ-GOV-18',
    label: { en: 'General or special meeting', fr: 'Assemblée générale ou extraordinaire' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ meetingKind: z.enum(['regular', 'special']), meetingDay: day, noticeGivenDay: day, agendaItems: z.array(ref).min(1).max(100) }).strict(),
    acts: {
      quorum_recorded: {
        payload: z.object({ present: count }).strict(),
        check: (ctx) => {
          const notice = needs(ctx, 'noticeDays')
          if (typeof notice !== 'number') return notice
          if (daysBetween(String(ctx.opening.noticeGivenDay), String(ctx.opening.meetingDay)) < notice) return [`notice was given less than ${notice} days before the meeting`, `l’avis a été donné moins de ${notice} jours avant l’assemblée`]
          const quorum = needs(ctx, 'quorum')
          if (typeof quorum !== 'number') return quorum
          return Number(ctx.payload.present) >= quorum ? null : [`quorum of ${quorum} not present`, `le quorum de ${quorum} n’est pas atteint`]
        },
      },
      motion_recorded: {
        payload: z.object({ agendaItem: ref, motion: text, outcome: z.enum(['carried', 'defeated', 'tabled']) }).strict(),
        after: ['quorum_recorded'],
        check: (ctx) => ctx.opening.meetingKind === 'special' && !(ctx.opening.agendaItems as string[]).includes(String(ctx.payload.agendaItem))
          ? ['a special meeting is confined to its declared agenda', 'une assemblée extraordinaire se limite à son ordre du jour déclaré'] : null,
      },
      closed: { payload: z.object({ summary: text }).strict(), after: ['quorum_recorded'], evidenceRequired: true, terminal: true },
    },
  },
  {
    key: 'convention',
    requirement: 'UEQ-GOV-08',
    label: { en: 'Convention', fr: 'Congrès' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ conventionDay: day, agendaItems: z.array(ref).min(1).max(200) }).strict(),
    acts: {
      delegate_credentialed: {
        // The store verifies the delegate is recorded eligible in that session's eligibility snapshot.
        payload: z.object({ delegateUserId: member, seat: z.enum(['delegate', 'alternate']), eligibilitySessionId: z.string().uuid() }).strict(),
        evidenceRequired: true,
        check: (ctx) => recorded(ctx, 'delegate_credentialed').some((h) => h.payload.delegateUserId === ctx.payload.delegateUserId)
          ? ['this member is already credentialed', 'ce membre est déjà accrédité'] : null,
      },
      committee_formed: { payload: z.object({ committee: ref, members: z.array(ref).min(1).max(50) }).strict() },
      resolution_submitted: {
        payload: z.object({ resolutionRef: ref, submittedDay: day, submittedByUserId: member, text }).strict(),
        check: (ctx) => {
          const deadline = needs(ctx, 'resolutionDeadlineDays')
          if (typeof deadline !== 'number') return deadline
          if (daysBetween(String(ctx.payload.submittedDay), String(ctx.opening.conventionDay)) < deadline) return [`resolutions close ${deadline} days before the convention`, `le dépôt des résolutions prend fin ${deadline} jours avant le congrès`]
          return recorded(ctx, 'delegate_credentialed').some((h) => h.payload.delegateUserId === ctx.payload.submittedByUserId)
            ? null : ['only a credentialed delegate submits a resolution', 'seule une personne déléguée accréditée présente une résolution']
        },
      },
      quorum_recorded: {
        payload: z.object({ present: count }).strict(),
        after: ['delegate_credentialed'],
        check: (ctx) => {
          const credentialed = recorded(ctx, 'delegate_credentialed').filter((h) => h.payload.seat === 'delegate').length
          if (Number(ctx.payload.present) > credentialed) return ['more delegates present than credentialed', 'plus de personnes déléguées présentes que d’accréditées']
          const quorum = needs(ctx, 'quorum')
          if (typeof quorum !== 'number') return quorum
          return Number(ctx.payload.present) >= quorum ? null : [`quorum of ${quorum} delegates not present`, `le quorum de ${quorum} personnes déléguées n’est pas atteint`]
        },
      },
      resolution_decided: {
        payload: z.object({ resolutionRef: ref, outcome: z.enum(['adopted', 'defeated', 'referred']), reasons: text }).strict(),
        after: ['quorum_recorded'],
        decision: true,
        check: (ctx) => recorded(ctx, 'resolution_submitted').some((h) => h.payload.resolutionRef === ctx.payload.resolutionRef)
          ? null : ['no such resolution was submitted', 'aucune résolution portant cette référence n’a été présentée'],
      },
      closed: { payload: z.object({ summary: text }).strict(), after: ['quorum_recorded'], evidenceRequired: true, terminal: true },
    },
  },
  {
    key: 'governance_record',
    requirement: 'UEQ-GOV-12',
    label: { en: 'Referendum, amendment, oath or compensation record', fr: 'Référendum, modification, serment ou rémunération' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ recordKind: z.enum(['communication', 'referendum', 'constitutional_amendment', 'oath_of_office', 'officer_compensation']), summary: text }).strict(),
    acts: {
      approved: decided([], z.enum(['approved', 'rejected'])),
      oath_taken: {
        payload: z.object({ officeHolderUserId: member, takenDay: day }).strict(),
        after: ['approved'],
        evidenceRequired: true,
        check: (ctx) => ctx.opening.recordKind !== 'oath_of_office' ? ['only an oath-of-office record carries an oath', 'seul un dossier de serment d’entrée en fonction comporte un serment']
          : onlyAfter('approved', 'approved', ['the record was rejected: no oath is taken under it', 'le dossier a été rejeté : aucun serment n’est prêté en vertu de celui-ci'])(ctx),
      },
      closed: { payload: none, after: ['approved'], terminal: true },
    },
  },
  {
    key: 'committee',
    requirement: 'UEQ-GOV-13',
    label: { en: 'Committee', fr: 'Comité' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ committee: ref, terms: text, termEndsDay: day }).strict(),
    acts: {
      chair_appointed: {
        payload: z.object({ chairUserId: member, reasons: text }).strict(),
        decision: true,
        check: (ctx) => termEnded(ctx),
      },
      member_appointed: { payload: z.object({ memberUserId: member }).strict(), check: (ctx) => termEnded(ctx) },
      power_delegated: {
        // A committee confers kernel authority only through an explicit delegation. The store verifies the one named here: live,
        // accepted by a member of this committee, carrying these powers, and ending no later than the committee's term.
        payload: z.object({ delegationRef: z.string().uuid(), powers: z.array(ref).min(1).max(20) }).strict(),
        after: ['chair_appointed'],
        evidenceRequired: true,
        check: (ctx) => termEnded(ctx),
      },
      vacancy_declared: { payload: z.object({ seat: ref }).strict(), decision: true },
      closed: { payload: none, terminal: true },
    },
  },
  {
    key: 'election_conduct',
    requirement: 'UEQ-GOV-19',
    label: { en: 'Election conduct', fr: 'Déroulement d’une élection' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ office: ref, method: z.enum(['electronic', 'paper']), timeZone: ref.refine(isTimeZone, 'must be a recognized time zone, such as America/Toronto'), windowOpensAt: instant, windowClosesAt: instant }).strict()
      .refine((v) => Date.parse(v.windowClosesAt) > Date.parse(v.windowOpensAt), 'the voting window must close after it opens'),
    acts: {
      nomination_recorded: {
        payload: z.object({ nomineeUserId: member, nominatorRef: ref }).strict(),
        check: (ctx) => recorded(ctx, 'nomination_recorded').some((h) => h.payload.nomineeUserId === ctx.payload.nomineeUserId) ? ['already nominated', 'cette personne est déjà candidate'] : null,
      },
      acclamation_declared: {
        payload: z.object({ electedUserId: member, reasons: text }).strict(),
        after: ['nomination_recorded'],
        decision: true,
        terminal: true,
        check: (ctx) => {
          const nominees = recorded(ctx, 'nomination_recorded').map((h) => h.payload.nomineeUserId)
          return nominees.length === 1 && nominees[0] === ctx.payload.electedUserId ? null : ['acclamation needs exactly one nominee', 'l’acclamation exige une seule personne candidate']
        },
      },
      paper_count_recorded: {
        payload: z.object({ countedAt: instant, tally: z.array(ref).min(1).max(50) }).strict(),
        after: ['nomination_recorded'],
        evidenceRequired: true,
        check: (ctx) => {
          if (ctx.opening.method !== 'paper') return ['an electronic election takes no paper count: methods are never mixed', 'une élection électronique ne comporte aucun dépouillement papier : les méthodes ne sont jamais combinées']
          const at = Date.parse(String(ctx.payload.countedAt))
          return at < Date.parse(String(ctx.opening.windowClosesAt)) ? ['ballots are counted only after the voting window closes', 'les bulletins ne sont dépouillés qu’après la clôture du scrutin'] : null
        },
      },
      result_recorded: {
        payload: z.object({ electedUserId: member, tieResolution: z.enum(['none', 'adopted_tie_rule']), reasons: text }).strict(),
        after: ['nomination_recorded'],
        decision: true,
        check: (ctx) => {
          if (ctx.now.getTime() < Date.parse(String(ctx.opening.windowClosesAt))) return ['the result is recorded only after the voting window closes', 'le résultat n’est consigné qu’après la clôture du scrutin']
          return recorded(ctx, 'nomination_recorded').some((h) => h.payload.nomineeUserId === ctx.payload.electedUserId) ? null : ['the elected person was not nominated', 'la personne élue n’avait pas été mise en candidature']
        },
      },
      appeal_recorded: {
        payload: z.object({ grounds: text }).strict(),
        after: ['result_recorded'],
        recordedBy: EVERY_PARTY,
        check: (ctx) => {
          const window = needs(ctx, 'appealDays')
          if (typeof window !== 'number') return window
          return ctx.history.some((h) => h.act === 'result_recorded') && ctx.now.getTime() - resultAt(ctx) <= window * DAY_MS ? null : ['the appeal window has closed', 'le délai d’appel est expiré']
        },
      },
      closed: { payload: none, after: ['result_recorded', 'acclamation_declared'], terminal: true },
    },
  },
  {
    key: 'office_vacancy',
    requirement: 'UEQ-GOV-09',
    label: { en: 'Office vacancy', fr: 'Vacance d’une fonction' },
    openerRole: 'handler',
    subjectRequired: false,
    opening: z.object({ office: ref, summary: text }).strict(),
    acts: {
      vacancy_declared: decided([], z.enum(['declared', 'not_vacant'])),
      nomination_recorded: {
        payload: z.object({ nomineeUserId: member, nominatorRef: ref }).strict(),
        after: ['vacancy_declared'],
        check: onlyAfter('vacancy_declared', 'declared', ['the vacancy was not declared', 'la vacance n’a pas été déclarée']),
      },
      successor_installed: {
        // The succession itself is the kernel's office succession. The store verifies that the mandate named here is the
        // successor's own accepted office, issued after the vacancy was declared.
        payload: z.object({ successorUserId: member, successionRef: z.string().uuid() }).strict(),
        after: ['nomination_recorded'],
        evidenceRequired: true,
        terminal: true,
        check: (ctx) => recorded(ctx, 'nomination_recorded').some((h) => h.payload.nomineeUserId === ctx.payload.successorUserId) ? null : ['the successor was not nominated', 'la personne successeure n’avait pas été mise en candidature'],
      },
    },
  },
  {
    // Board and national-executive responsibilities are distinct authority domains: each is decided by its own act, under the
    // mandate kind the organization adopts for it, and the policy may not give both to one kind. Equity monitoring grants are
    // reviewed by the board.
    key: 'board_resolution',
    requirement: 'UEQ-GOV-10',
    label: { en: 'Board or executive resolution', fr: 'Résolution du conseil ou de l’exécutif' },
    openerRole: 'handler',
    subjectRequired: false,
    separatedDecisions: [['board_decided', 'executive_decided']],
    opening: z.object({ responsibility: z.enum(['board', 'national_executive', 'equity_grant_review']), summary: text, equityGrantRef: z.string().uuid().nullable() }).strict()
      .refine((o) => (o.responsibility === 'equity_grant_review') === (o.equityGrantRef !== null), 'an equity grant review names the grant, and only it does'),
    acts: {
      board_decided: {
        ...decided([], z.enum(['adopted', 'rejected', 'grant_continued', 'grant_revoked'])),
        check: (ctx) => {
          if (ctx.opening.responsibility === 'national_executive') return ['a national-executive responsibility is not decided by the board', 'une responsabilité de l’exécutif national n’est pas tranchée par le conseil']
          const grantOutcome = ['grant_continued', 'grant_revoked'].includes(String(ctx.payload.outcome))
          return grantOutcome === (ctx.opening.responsibility === 'equity_grant_review') ? null : ['the outcome does not fit this responsibility', 'le résultat ne correspond pas à cette responsabilité']
        },
      },
      executive_decided: {
        ...decided([], z.enum(['adopted', 'rejected'])),
        check: (ctx) => ctx.opening.responsibility === 'national_executive' ? null : ['a board responsibility is not decided by the national executive', 'une responsabilité du conseil n’est pas tranchée par l’exécutif national'],
      },
      closed: { payload: none, after: ['board_decided', 'executive_decided'], terminal: true },
    },
  },
  {
    // A member temporarily appointed to an excluded-management position cannot hold union office meanwhile. The suspension
    // pauses the named office mandates through the kernel and denies title-gated routes until an empowered office reinstates.
    key: 'excluded_management_appointment',
    requirement: 'UEQ-GOV-20',
    label: { en: 'Excluded-management appointment', fr: 'Nomination à un poste exclu' },
    openerRole: 'handler',
    subjectRequired: true,
    subjectPermanent: true,
    opening: z.object({ position: ref, reason: text, effectiveFromDay: day, effectiveUntilDay: day }).strict()
      .refine((o) => o.effectiveUntilDay > o.effectiveFromDay, 'the appointment must end after it starts'),
    acts: {
      offices_suspended: {
        payload: z.object({ officeMandateIds: z.array(z.string().uuid()).min(1).max(20), reasons: text }).strict(),
        decision: true,
        check: (ctx) => recorded(ctx, 'offices_suspended').length ? ['the offices are already suspended', 'les fonctions sont déjà suspendues'] : null,
      },
      reinstated: {
        payload: z.object({ reasons: text }).strict(),
        after: ['offices_suspended'],
        decision: true,
        terminal: true,
      },
    },
  },
]

const role = z.enum(MATTER_ROLES)

/** Acts every type shares. Roster changes are recorded acts; a note is never a decision. */
export const COMMON_ACTS: Readonly<Record<string, ActDefinition>> = {
  party_granted: { payload: z.object({ principalUserId: ref, role }).strict(), handlerOnly: true },
  party_revoked: { payload: z.object({ principalUserId: ref, role }).strict(), handlerOnly: true },
  note_recorded: { payload: z.object({ note: text }).strict(), recordedBy: EVERY_PARTY },
  reopened: { payload: z.object({ reason: text }).strict(), decision: true },
}

export const MATTER_TYPES: Readonly<Record<string, MatterTypeDefinition>> = Object.freeze(Object.fromEntries(TYPES.map((t) => [t.key, t])))
export const MATTER_TYPE_KEYS = TYPES.map((t) => t.key)

export function actDefinition(type: MatterTypeDefinition, act: string): ActDefinition | undefined {
  return Object.hasOwn(type.acts, act) ? type.acts[act] : Object.hasOwn(COMMON_ACTS, act) ? COMMON_ACTS[act] : undefined
}

/** Remedies a policy grievance may carry when the adopted policy does not name its own list (FED-10). */
export const DEFAULT_POLICY_GRIEVANCE_REMEDIES: readonly string[] = ['declaration', 'policy_change']
