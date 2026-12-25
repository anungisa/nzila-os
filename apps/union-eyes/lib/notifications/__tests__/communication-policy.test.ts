import { describe, expect, it } from 'vitest'
import {
  PROCEDURAL_FLOOR,
  communicationClassOf,
  decideCommunication,
  nextDigestAt,
  previewMustBeNeutral,
  resolveCommunicationPolicy,
  type CommunicationPolicy,
} from '../communication-policy'
import type { StoredNotificationPreferences } from '../preference-policy'

const prefs = (over: Partial<StoredNotificationPreferences> = {}): StoredNotificationPreferences => ({
  emailEnabled: true, smsEnabled: false, pushEnabled: true, inAppEnabled: true,
  claimUpdates: true, documentUpdates: true, deadlineAlerts: true, systemAnnouncements: true,
  quietHoursStart: null, quietHoursEnd: null, digestFrequency: 'immediate', ...over,
})
// 23:30 in Toronto (EST) on Friday 2027-01-15; 10:00 Toronto on the same Friday.
const lateEvening = new Date('2027-01-16T04:30:00Z')
const morning = new Date('2027-01-15T15:00:00Z')
const zone = 'America/Toronto'
const all = ['email', 'sms', 'push', 'in_app'] as const

const decide = (over: Partial<Parameters<typeof decideCommunication>[0]>) =>
  decideCommunication({ preferences: prefs(), channel: 'email', communicationClass: null, now: morning, timeZone: zone, policy: PROCEDURAL_FLOOR, reachable: all, ...over })

describe('governed communication classes', () => {
  it('a deadline alert is at least material procedural and a security alert mandatory institutional; a sender cannot declare them non-essential', () => {
    expect(communicationClassOf('deadline_alert')).toBe('material_procedural')
    expect(communicationClassOf('deadline_alert', 'general_activity')).toBe('material_procedural')
    expect(communicationClassOf('deadline_alert', 'imminent_escalation')).toBe('imminent_escalation')
    expect(communicationClassOf('security_alert', 'promotional')).toBe('mandatory_institutional')
    expect(communicationClassOf('claim_update')).toBeNull()
    expect(communicationClassOf(undefined, 'promotional')).toBe('promotional')
  })

  it('a member\'s category opt-out does not suppress a mandatory deadline alert', () => {
    const optedOut = prefs({ deadlineAlerts: false })
    expect(decide({ preferences: optedOut, category: 'deadline_alert', communicationClass: 'material_procedural' })).toEqual({ action: 'send', neutralPreview: false })
  })

  it('a declined channel moves a mandatory notice to the next permitted channel the member has not declined', () => {
    expect(decide({ preferences: prefs({ emailEnabled: false }), communicationClass: 'formal_notice' }))
      .toMatchObject({ action: 'reroute', channel: 'in_app' })
    // SMS is not permitted for a formal notice by the floor: never used, even when the member has it on.
    expect(decide({ preferences: prefs({ smsEnabled: true }), channel: 'sms', communicationClass: 'formal_notice' }))
      .toMatchObject({ action: 'reroute', channel: 'in_app', reason: expect.stringContaining('not permitted') })
  })

  it('escalates to the policy\'s accountable roles, never suppresses, when no permitted channel reaches the member', () => {
    const none = prefs({ emailEnabled: false, inAppEnabled: false })
    expect(decide({ preferences: none, communicationClass: 'material_procedural' }))
      .toEqual({ action: 'escalate', reason: expect.stringContaining('no permitted channel'), escalationRoles: ['admin', 'president'] })
    expect(decide({ preferences: null, communicationClass: 'material_procedural', reachable: [] }))
      .toMatchObject({ action: 'escalate' })
  })

  it('quiet hours defer a material notice but not an imminent escalation, as the floor decides', () => {
    const quiet = prefs({ quietHoursStart: '22:00', quietHoursEnd: '07:00' })
    expect(decide({ preferences: quiet, communicationClass: 'material_procedural', now: lateEvening }))
      .toEqual({ action: 'defer', reason: 'deferred: quiet hours until 07:00', until: '2027-01-16T12:00:00.000Z', digest: false })
    expect(decide({ preferences: quiet, communicationClass: 'imminent_escalation', now: lateEvening })).toEqual({ action: 'send', neutralPreview: false })
  })

  it('follows the adopted policy: a routine reminder made mandatory is not suppressed; the floor leaves it optional', () => {
    const adopted: CommunicationPolicy = structuredClone(PROCEDURAL_FLOOR)
    adopted.classes.routine_reminder = { mandatory: true, channels: ['email'], quietHours: 'override', escalationRoles: ['steward'] }
    const optedOut = prefs({ deadlineAlerts: false })
    expect(decide({ preferences: optedOut, category: 'deadline_alert', communicationClass: 'routine_reminder' })).toMatchObject({ action: 'suppress' })
    expect(decide({ preferences: optedOut, category: 'deadline_alert', communicationClass: 'routine_reminder', policy: adopted })).toEqual({ action: 'send', neutralPreview: false })
    expect(decide({ preferences: prefs({ emailEnabled: false }), communicationClass: 'routine_reminder', policy: adopted }))
      .toMatchObject({ action: 'escalate', escalationRoles: ['steward'] })
  })

  it('an adopted policy that does not parse confers nothing: the procedural floor applies', () => {
    expect(resolveCommunicationPolicy(null)).toEqual({ policy: PROCEDURAL_FLOOR, source: 'procedural_floor' })
    expect(resolveCommunicationPolicy({ version: 3, content: { schema: 'ue.communications.v1', classes: {} } }).source).toBe('procedural_floor')
    expect(resolveCommunicationPolicy({ version: 3, content: PROCEDURAL_FLOOR }).source).toBe('adopted:v3')
  })
})

describe('optional communications', () => {
  it('honour channel and category opt-outs', () => {
    expect(decide({ preferences: prefs({ emailEnabled: false }), communicationClass: 'general_activity' })).toMatchObject({ action: 'suppress' })
    expect(decide({ preferences: prefs({ claimUpdates: false }), category: 'claim_update' })).toMatchObject({ action: 'suppress' })
  })

  it('a declared non-essential class waits for the member\'s digest; an unclassified one is not batched; never means none', () => {
    expect(decide({ preferences: prefs({ digestFrequency: 'daily' }), communicationClass: 'general_activity' }))
      .toEqual({ action: 'defer', reason: 'deferred: daily digest', until: '2027-01-16T13:00:00.000Z', digest: true })
    expect(decide({ preferences: prefs({ digestFrequency: 'weekly' }), communicationClass: 'promotional' }))
      .toMatchObject({ action: 'defer', until: '2027-01-18T13:00:00.000Z', digest: true })
    expect(decide({ preferences: prefs({ digestFrequency: 'daily' }), category: 'claim_update' })).toEqual({ action: 'send', neutralPreview: false })
    expect(decide({ preferences: prefs({ digestFrequency: 'never' }), communicationClass: 'promotional' })).toMatchObject({ action: 'suppress' })
    expect(decide({ preferences: prefs({ digestFrequency: 'daily' }), communicationClass: 'general_activity', digestDelivery: true })).toEqual({ action: 'send', neutralPreview: false })
  })

  it('the next digest instant is strictly later, read in the organization zone', () => {
    expect(nextDigestAt('daily', new Date('2027-01-15T13:00:00Z'), zone)).toBe('2027-01-16T13:00:00.000Z')
    expect(nextDigestAt('daily', new Date('2027-01-15T12:59:00Z'), zone)).toBe('2027-01-15T13:00:00.000Z')
    expect(nextDigestAt('weekly', new Date('2027-01-18T13:00:00Z'), zone)).toBe('2027-01-25T13:00:00.000Z')
  })
})

describe('notification previews', () => {
  it('SMS and push never preview case or governed content; email does only when the sender marks it confidential; in-app always may', () => {
    expect(previewMustBeNeutral({ channel: 'sms', category: 'claim_update', communicationClass: null })).toBe(true)
    expect(previewMustBeNeutral({ channel: 'push', communicationClass: 'formal_notice' })).toBe(true)
    expect(previewMustBeNeutral({ channel: 'push', communicationClass: 'promotional' })).toBe(false)
    expect(previewMustBeNeutral({ channel: 'email', category: 'claim_update', communicationClass: null })).toBe(false)
    expect(previewMustBeNeutral({ channel: 'email', communicationClass: null, confidential: true })).toBe(true)
    expect(previewMustBeNeutral({ channel: 'in_app', communicationClass: 'formal_notice', confidential: true })).toBe(false)
    expect(decide({ preferences: prefs({ smsEnabled: true }), channel: 'sms', category: 'claim_update' })).toEqual({ action: 'send', neutralPreview: true })
  })
})
