/**
 * A date as a source system wrote it. `new Date()` turns 30 February into 2 March, reads "5" as a year and takes 04/05/2019 month
 * first in the server's own zone, so a wrong date would be stored as history without a word (UEQ-MIG-01). Only a calendar day, or a
 * time that names its zone, is a date here; anything else is null and the caller refuses it or holds it as undated.
 */
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(Z|[+-]\d{2}:?\d{2}))?$/i

export const SOURCE_DATE_FORM = 'a calendar day (YYYY-MM-DD) or a time with its zone (YYYY-MM-DDThh:mm:ssZ)'

export function sourceInstant(raw: unknown): Date | null {
  const match = typeof raw === 'string' ? ISO.exec(raw.trim()) : null
  if (!match) return null
  const [year, month, day, hour, minute, second, ms] = match.slice(1, 8).map((part) => Number(part ?? 0))
  // Legacy systems write an empty date as year 1.
  if (year < 1800 || hour > 23 || minute > 59 || second > 59) return null
  const wall = new Date(Date.UTC(year, month - 1, day, hour, minute, second, match[7] ? ms * 10 ** (3 - match[7].length) : 0))
  if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day) return null
  const zone = match[8]?.toUpperCase()
  if (!zone || zone === 'Z') return wall
  const [zoneHour, zoneMinute] = [Number(zone.slice(1, 3)), Number(zone.slice(-2))]
  if (zoneHour > 14 || zoneMinute > 59) return null
  return new Date(wall.getTime() - (zone[0] === '-' ? -1 : 1) * (zoneHour * 60 + zoneMinute) * 60_000)
}
