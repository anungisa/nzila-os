import { describe, expect, it } from 'vitest'
import { CANADIAN_TIME_ZONES, showInZone, zonedInstant } from '../zoned-instant'

describe('a wall-clock time belongs to its own zone', () => {
  it.each([
    ['2026-07-01T09:00', 'America/Toronto', '2026-07-01T13:00:00.000Z'],
    ['2026-01-15T09:00', 'America/Toronto', '2026-01-15T14:00:00.000Z'],
    ['2026-07-01T09:00', 'America/Vancouver', '2026-07-01T16:00:00.000Z'],
    ['2026-07-01T09:00', 'America/St_Johns', '2026-07-01T11:30:00.000Z'],
    ['2026-07-01T00:00', 'America/Regina', '2026-07-01T06:00:00.000Z'],
  ])('%s in %s is %s', (local, zone, instant) => {
    expect(zonedInstant(local, zone)).toBe(instant)
  })

  it('refuses the hour a spring change skips and takes the first of a repeated hour', () => {
    expect(zonedInstant('2026-03-08T02:30', 'America/Toronto')).toBeNull()
    expect(zonedInstant('2026-11-01T01:30', 'America/Toronto')).toBe('2026-11-01T05:30:00.000Z')
  })

  it('refuses text that is not a wall-clock time', () => {
    for (const value of ['', '2026-07-01', '2026-13-01T09:00', '2026-07-01T09:00Z']) expect(zonedInstant(value, 'America/Toronto')).toBeNull()
  })

  it('shows an instant in its zone whatever zone the reader is in, for every zone offered', () => {
    expect(showInZone('2026-07-01T13:00:00.000Z', 'America/Toronto', 'en-CA')).toMatch(/9:00.*\(America\/Toronto\)$/)
    for (const zone of CANADIAN_TIME_ZONES) expect(showInZone('2026-07-01T13:00:00.000Z', zone, 'fr-CA')).toContain(zone)
  })
})
