/**
 * Governed communication classes (C17). Pure.
 *
 * Members configure their own experience: channels, non-essential categories, digest frequency and quiet hours. They do
 * not configure the institution's procedural accountability. The organization's adopted `policy/communications`
 * instrument (governance instruments: versioned, approved by someone other than its author) decides, per class, whether a
 * communication is mandatory, the channels it may use (in order), whether quiet hours defer it, and which roles are
 * accountable when no permitted channel reaches the member. Without an adopted, readable policy the procedural floor
 * below applies: it never suppresses a procedural notice and encodes no jurisdiction's statutory or contractual rules.
 *
 * A mandatory communication is never suppressed. A channel the member declined is replaced by the next permitted channel
 * the member has not declined and that can reach them; when none can, the responsible actor is escalated to instead.
 */
import { z } from 'zod'
import {
  channelEnabled,
  decideNotificationPreference,
  localMinuteAndWeekday,
  quietHoursUntil,
  type NotificationCategory,
  type NotificationChannel,
  type StoredNotificationPreferences,
} from './preference-policy'

export const NOTIFICATION_CHANNELS = ['email', 'sms', 'push', 'in_app'] as const satisfies readonly NotificationChannel[]

/** Classes the governed policy decides. */
export const GOVERNED_CLASSES = ['routine_reminder', 'material_procedural', 'formal_notice', 'imminent_escalation', 'mandatory_institutional'] as const
/** Non-essential classes: always the member's choice, and the only ones a digest may batch. */
export const MEMBER_CLASSES = ['general_activity', 'promotional'] as const
export const COMMUNICATION_CLASSES = [...MEMBER_CLASSES, ...GOVERNED_CLASSES] as const

export type GovernedClass = (typeof GOVERNED_CLASSES)[number]
export type CommunicationClass = (typeof COMMUNICATION_CLASSES)[number]

/** What a person is told a class is, in English and in French. */
export const COMMUNICATION_CLASS_NAMES: Record<CommunicationClass, [string, string]> = {
  general_activity: ['general activity', 'activité générale'],
  promotional: ['promotional', 'message promotionnel'],
  routine_reminder: ['routine reminder', 'rappel courant'],
  material_procedural: ['procedural notice', 'avis de procédure'],
  formal_notice: ['formal notice', 'avis officiel'],
  imminent_escalation: ['imminent deadline', 'échéance imminente'],
  mandatory_institutional: ['mandatory notice', 'avis obligatoire'],
}

export const COMMUNICATION_POLICY_KEY = 'communications'
export const COMMUNICATION_POLICY_SCHEMA = 'ue.communications.v1'

const ROLE = /^[a-z][a-z0-9_]{1,63}$/
const classRule = z
  .object({
    mandatory: z.boolean(),
    channels: z.array(z.enum(NOTIFICATION_CHANNELS)).min(1).max(4).refine((list) => new Set(list).size === list.length, 'channels repeat'),
    quietHours: z.enum(['defer', 'override']),
    escalationRoles: z.array(z.string().regex(ROLE)).min(1).max(10),
  })
  .strict()

export const communicationPolicySchema = z
  .object({
    schema: z.literal(COMMUNICATION_POLICY_SCHEMA),
    classes: z.object(Object.fromEntries(GOVERNED_CLASSES.map((name) => [name, classRule])) as Record<GovernedClass, typeof classRule>).strict(),
  })
  .strict()

export type CommunicationPolicy = z.infer<typeof communicationPolicySchema>
export type ClassRule = z.infer<typeof classRule>

export const ADMINISTRATORS = ['admin', 'president']

/** Applies while no readable policy is adopted. Procedural notices are mandatory; only routine reminders are optional. */
export const PROCEDURAL_FLOOR: CommunicationPolicy = {
  schema: COMMUNICATION_POLICY_SCHEMA,
  classes: {
    routine_reminder: { mandatory: false, channels: ['in_app', 'email', 'push', 'sms'], quietHours: 'defer', escalationRoles: ADMINISTRATORS },
    material_procedural: { mandatory: true, channels: ['in_app', 'email'], quietHours: 'defer', escalationRoles: ADMINISTRATORS },
    formal_notice: { mandatory: true, channels: ['in_app', 'email'], quietHours: 'defer', escalationRoles: ADMINISTRATORS },
    imminent_escalation: { mandatory: true, channels: ['in_app', 'email', 'sms'], quietHours: 'override', escalationRoles: ADMINISTRATORS },
    mandatory_institutional: { mandatory: true, channels: ['in_app', 'email'], quietHours: 'override', escalationRoles: ADMINISTRATORS },
  },
}

export interface ResolvedCommunicationPolicy {
  policy: CommunicationPolicy
  /** `adopted:v<n>` for an approved instrument version, `procedural_floor` otherwise. */
  source: string
}

/** An adopted version that does not parse confers nothing: the floor applies, never a weaker reading. */
export function resolveCommunicationPolicy(current: { version: number; content: unknown } | null): ResolvedCommunicationPolicy {
  if (!current) return { policy: PROCEDURAL_FLOOR, source: 'procedural_floor' }
  const parsed = communicationPolicySchema.safeParse(current.content)
  return parsed.success ? { policy: parsed.data, source: `adopted:v${current.version}` } : { policy: PROCEDURAL_FLOOR, source: 'procedural_floor' }
}

const isGoverned = (value: string): value is GovernedClass => (GOVERNED_CLASSES as readonly string[]).includes(value)
const isMemberClass = (value: string): boolean => (MEMBER_CLASSES as readonly string[]).includes(value)

/**
 * The class a notification travels as. A deadline alert is at least a material procedural alert and a security alert a
 * mandatory institutional communication: a sender may declare a governed class for them, never a member class. A
 * notification with neither category nor class stays unclassified and keeps the optional rule (no digest batching).
 */
export function communicationClassOf(category?: NotificationCategory, declared?: CommunicationClass | null): CommunicationClass | null {
  const floor: GovernedClass | null = category === 'security_alert' ? 'mandatory_institutional' : category === 'deadline_alert' ? 'material_procedural' : null
  if (declared && (COMMUNICATION_CLASSES as readonly string[]).includes(declared)) return floor && isMemberClass(declared) ? floor : declared
  return floor
}

const CASE_CATEGORIES: readonly NotificationCategory[] = ['claim_update', 'document_update', 'deadline_alert']

/**
 * Whether the outbound preview must be neutral. A lock-screen channel (SMS, push) never carries case or governed content;
 * any external channel is neutral when the sender marks the notification confidential. In-app is inside the session.
 */
export function previewMustBeNeutral(input: { channel: NotificationChannel; category?: NotificationCategory; communicationClass: CommunicationClass | null; confidential?: boolean }): boolean {
  if (input.channel === 'in_app') return false
  if (input.confidential === true) return true
  if (input.confidential === false) return false
  if (input.channel === 'email') return false
  return (input.category !== undefined && CASE_CATEGORIES.includes(input.category)) || (input.communicationClass !== null && isGoverned(input.communicationClass))
}

const DIGEST_MINUTE = 8 * 60

/** The next digest instant in the organization's zone: 08:00 daily, or Monday 08:00 weekly; always strictly after `now`. */
export function nextDigestAt(frequency: 'daily' | 'weekly', now: Date, timeZone: string): string {
  const { minute, weekday } = localMinuteAndWeekday(now, timeZone)
  let wait = DIGEST_MINUTE - minute
  if (frequency === 'daily') {
    if (wait <= 0) wait += 1440
  } else {
    wait += ((8 - weekday) % 7) * 1440
    if (wait <= 0) wait += 7 * 1440
  }
  return new Date(Math.floor(now.getTime() / 60000) * 60000 + wait * 60000).toISOString()
}

export type CommunicationDecision =
  | { action: 'send'; neutralPreview: boolean }
  | { action: 'suppress'; reason: string }
  | { action: 'defer'; reason: string; until: string; digest: boolean }
  | { action: 'reroute'; channel: NotificationChannel; reason: string }
  | { action: 'escalate'; reason: string; escalationRoles: string[] }

export function decideCommunication(input: {
  preferences: StoredNotificationPreferences | null
  channel: NotificationChannel
  category?: NotificationCategory
  communicationClass: CommunicationClass | null
  priority?: string
  confidential?: boolean
  now: Date
  timeZone: string
  policy: CommunicationPolicy
  /** Channels that can reach this recipient now: a configured provider and an address. */
  reachable: readonly NotificationChannel[]
  /** The combined digest itself, which is not batched again. */
  digestDelivery?: boolean
}): CommunicationDecision {
  const cls = input.communicationClass
  const neutralPreview = (channel: NotificationChannel) =>
    previewMustBeNeutral({ channel, category: input.category, communicationClass: cls, confidential: input.confidential })
  const rule = cls && isGoverned(cls) ? input.policy.classes[cls] : null

  if (!rule || !rule.mandatory) {
    const base = decideNotificationPreference({
      preferences: input.preferences,
      channel: input.channel,
      category: input.category,
      priority: input.priority,
      now: input.now,
      timeZone: input.timeZone,
    })
    if (base.action === 'suppress') return base
    if (base.action === 'defer') return { ...base, digest: false }
    const frequency = input.preferences?.digestFrequency
    if (cls && isMemberClass(cls) && !input.digestDelivery && input.priority !== 'urgent') {
      if (frequency === 'never') return { action: 'suppress', reason: `suppressed: the member receives no ${cls} communications` }
      if (frequency === 'daily' || frequency === 'weekly')
        return { action: 'defer', reason: `deferred: ${frequency} digest`, until: nextDigestAt(frequency, input.now, input.timeZone), digest: true }
    }
    return { action: 'send', neutralPreview: neutralPreview(input.channel) }
  }

  const prefs = input.preferences
  const usable = rule.channels.filter((channel) => (!prefs || channelEnabled(prefs, channel) !== false) && input.reachable.includes(channel))
  if (usable.length === 0)
    return {
      action: 'escalate',
      reason: `escalated: no permitted channel reaches the member for a ${cls} communication`,
      escalationRoles: [...rule.escalationRoles],
    }
  if (prefs && rule.quietHours === 'defer' && input.priority !== 'urgent') {
    const until = quietHoursUntil(prefs, input.now, input.timeZone)
    if (until) return { action: 'defer', reason: `deferred: quiet hours until ${prefs.quietHoursEnd}`, until, digest: false }
  }
  if (usable.includes(input.channel)) return { action: 'send', neutralPreview: neutralPreview(input.channel) }
  return {
    action: 'reroute',
    channel: usable[0],
    reason: `rerouted: ${input.channel} is ${rule.channels.includes(input.channel) ? 'declined or unreachable' : 'not permitted'} for a ${cls} communication`,
  }
}
