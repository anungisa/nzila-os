/**
 * Wall-clock times that belong to an organization, not to the browser that types them. A `datetime-local` value has no zone: read
 * with `new Date()` it silently takes the reader's own, so an officer in Vancouver would record a Toronto voting window three
 * hours late. These read and show it in the zone it belongs to.
 */
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/

/** The zones Canadian organizations keep, west to east. */
export const CANADIAN_TIME_ZONES = [
  'America/Vancouver', 'America/Whitehorse', 'America/Edmonton', 'America/Yellowknife', 'America/Regina', 'America/Winnipeg',
  'America/Toronto', 'America/Iqaluit', 'America/Halifax', 'America/Moncton', 'America/St_Johns',
] as const

/** What a person picks from: the city and the name of its time, in English and in French. */
export const TIME_ZONE_WORDS: Record<(typeof CANADIAN_TIME_ZONES)[number], [string, string]> = {
  'America/Vancouver': ['Vancouver (Pacific Time)', 'Vancouver (heure du Pacifique)'],
  'America/Whitehorse': ['Whitehorse (Yukon Time)', 'Whitehorse (heure du Yukon)'],
  'America/Edmonton': ['Edmonton (Mountain Time)', 'Edmonton (heure des Rocheuses)'],
  'America/Yellowknife': ['Yellowknife (Mountain Time)', 'Yellowknife (heure des Rocheuses)'],
  'America/Regina': ['Regina (Central Standard Time all year)', 'Regina (heure normale du Centre toute l’année)'],
  'America/Winnipeg': ['Winnipeg (Central Time)', 'Winnipeg (heure du Centre)'],
  'America/Toronto': ['Toronto (Eastern Time)', 'Toronto (heure de l’Est)'],
  'America/Iqaluit': ['Iqaluit (Eastern Time)', 'Iqaluit (heure de l’Est)'],
  'America/Halifax': ['Halifax (Atlantic Time)', 'Halifax (heure de l’Atlantique)'],
  'America/Moncton': ['Moncton (Atlantic Time)', 'Moncton (heure de l’Atlantique)'],
  'America/St_Johns': ['St. John’s (Newfoundland Time)', 'St. John’s (heure de Terre-Neuve)'],
}

/** The words of a recorded zone; a zone that is not offered keeps its identifier. */
export const timeZoneWords = (zone: string): [string, string] => TIME_ZONE_WORDS[zone as keyof typeof TIME_ZONE_WORDS] ?? [zone, zone]

const wallClock = (instant: number, timeZone: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(instant)).map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}
const asUtc = (local: string) => Date.parse(`${local}:00Z`)

/** The instant a wall-clock time names in a zone, or null when it names none (the hour skipped in spring). A repeated hour is its first occurrence. */
export function zonedInstant(local: string, timeZone: string): string | null {
  if (!LOCAL.test(local)) return null
  const wanted = local.slice(0, 16)
  const target = asUtc(wanted)
  if (Number.isNaN(target)) return null
  // The offset a day either side covers both sides of any change; the larger offset is the earlier instant.
  const offsets = [target - 86_400_000, target + 86_400_000].map((at) => asUtc(wallClock(at, timeZone)) - at)
  for (const offset of [...new Set(offsets)].sort((a, b) => b - a))
    if (wallClock(target - offset, timeZone) === wanted) return new Date(target - offset).toISOString()
  return null
}

/** An instant as people in that zone read it, with the zone named. */
export function showInZone(instant: string, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(instant)) + ` (${timeZone})`
}
