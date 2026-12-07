/**
 * Honouring a member's notification preferences (C17). Pure: given the stored preferences, the notification and the
 * organization's time zone, decide whether it is sent now, suppressed or deferred. This is the rule for optional
 * communications; a communication the organization's governed policy makes mandatory is decided by
 * `communication-policy.ts`, which never suppresses it.
 *
 *   - a channel the member turned off is never used;
 *   - a category the member turned off is not sent, except security alerts, which no preference suppresses;
 *   - during the member's quiet hours (read in the organization's own time zone) a notification that is neither urgent nor a
 *     security alert is deferred to the end of the quiet period, never dropped: a retry with the same idempotency key is
 *     decided again and sends once the period has ended.
 */
export const NOTIFICATION_CATEGORIES = ['claim_update', 'document_update', 'deadline_alert', 'system_announcement', 'security_alert'] as const
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number]

export interface StoredNotificationPreferences {
  emailEnabled: boolean | null
  smsEnabled: boolean | null
  pushEnabled: boolean | null
  inAppEnabled: boolean | null
  claimUpdates: boolean | null
  documentUpdates: boolean | null
  deadlineAlerts: boolean | null
  systemAnnouncements: boolean | null
  quietHoursStart: string | null
  quietHoursEnd: string | null
  /** immediate | daily | weekly | never; read only for communications the sender declares digestible. */
  digestFrequency?: string | null
  /** The member's own contact addresses, used when a mandatory notice is moved to a permitted alternative channel. */
  email?: string | null
  phone?: string | null
}

export type PreferenceDecision =
  | { action: 'send' }
  | { action: 'suppress'; reason: string }
  | { action: 'defer'; reason: string; until: string }

const CATEGORY_PREFERENCE: Record<Exclude<NotificationCategory, 'security_alert'>, keyof StoredNotificationPreferences> = {
  claim_update: 'claimUpdates',
  document_update: 'documentUpdates',
  deadline_alert: 'deadlineAlerts',
  system_announcement: 'systemAnnouncements',
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const minutes = (value: string) => {
  const m = HHMM.exec(value)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** The local wall-clock minute of the day and calendar day of `now` in `timeZone`. */
function localClock(now: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(now).map((p) => [p.type, p.value]))
  return { minute: Number(parts.hour) * 60 + Number(parts.minute) }
}

export function decideNotificationPreference(input: {
  preferences: StoredNotificationPreferences | null
  channel: 'email' | 'sms' | 'push' | 'in_app'
  category?: NotificationCategory
  priority?: string
  now: Date
  timeZone: string
}): PreferenceDecision {
  const prefs = input.preferences
  if (!prefs) return { action: 'send' }
  if (channelEnabled(prefs, input.channel) === false) return { action: 'suppress', reason: `suppressed: ${input.channel} disabled by user preference` }
  const category = input.category
  const security = category === 'security_alert'
  if (category && category !== 'security_alert' && prefs[CATEGORY_PREFERENCE[category]] === false)
    return { action: 'suppress', reason: `suppressed: ${category} disabled by user preference` }
  if (security || input.priority === 'urgent') return { action: 'send' }
  const until = quietHoursUntil(prefs, input.now, input.timeZone)
  return until ? { action: 'defer', reason: `deferred: quiet hours until ${prefs.quietHoursEnd}`, until } : { action: 'send' }
}

export type NotificationChannel = 'email' | 'sms' | 'push' | 'in_app'

export function channelEnabled(prefs: StoredNotificationPreferences, channel: NotificationChannel): boolean | null {
  return { email: prefs.emailEnabled, sms: prefs.smsEnabled, push: prefs.pushEnabled, in_app: prefs.inAppEnabled }[channel]
}

/** The end of the member's current quiet period (organization zone), or null when `now` is outside one or none is set. */
export function quietHoursUntil(prefs: Pick<StoredNotificationPreferences, 'quietHoursStart' | 'quietHoursEnd'>, now: Date, timeZone: string): string | null {
  const start = prefs.quietHoursStart ? minutes(prefs.quietHoursStart) : null
  const end = prefs.quietHoursEnd ? minutes(prefs.quietHoursEnd) : null
  if (start === null || end === null || start === end) return null
  const minute = localClock(now, timeZone).minute
  const inside = start < end ? minute >= start && minute < end : minute >= start || minute < end
  if (!inside) return null
  const wait = (end - minute + 1440) % 1440
  return new Date(Math.floor(now.getTime() / 60000) * 60000 + wait * 60000).toISOString()
}

/** The local wall-clock minute of the day and ISO weekday (1 = Monday) of `now` in `timeZone`. */
export function localMinuteAndWeekday(now: Date, timeZone: string): { minute: number; weekday: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit' })
    .formatToParts(now).map((p) => [p.type, p.value]))
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(String(parts.weekday)) + 1
  return { minute: Number(parts.hour) * 60 + Number(parts.minute), weekday }
}
