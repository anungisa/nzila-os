import { z } from 'zod'

/**
 * What an organization's own administrator may send when updating its profile. Every field is bounded and typed: the profile is
 * stored as sent and shown to other organizations, so nothing here is free text of unbounded size or a value of the wrong kind.
 * Unknown keys are refused rather than ignored, so a caller cannot learn that a field is silently dropped.
 */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** A real calendar date written YYYY-MM-DD: `new Date` alone normalizes impossible days (2020-02-31 becomes March), so the date is round-tripped. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const instant = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === value
}

/**
 * The two descriptive facts the organization screens keep in `organizations.settings`. That JSON is also read as authority: the credit
 * balance, the per-capita rate and the remittance day live in it, and so do stored security preferences that nothing enforces. No other
 * key is accepted here. Preferences are changed at /api/settings/organization, which has its own list
 * (lib/settings/organization-settings-policy.ts); a balance or a rate changes only through its own governed path.
 */
export const organizationProfileSettingsSchema = z
  .object({
    sector: z.string().trim().max(100),
    jurisdiction: z.string().trim().max(100),
  })
  .partial()
  .strict()

export const organizationPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    slug: z.string().trim().toLowerCase().min(2).max(100).regex(SLUG, 'slug must be lowercase letters, digits and single hyphens'),
    display_name: z.string().trim().max(255).nullable(),
    description: z.string().trim().max(2000).nullable(),
    charter_number: z.string().trim().max(100).nullable(),
    affiliation_date: z.string().trim().refine(isCalendarDate, 'affiliation_date must be a calendar date (YYYY-MM-DD)').nullable(),
    status: z.string().trim().min(1).max(50),
    email: z.string().trim().max(254).email().nullable(),
    phone: z.string().trim().max(40).nullable(),
    website: z.string().trim().max(500).url().refine((value) => /^https?:\/\//i.test(value), 'website must be an http or https address').nullable(),
    sectors: z.array(z.string().trim().min(1).max(100)).max(50),
    parent_id: z.guid().nullable(),
    settings: organizationProfileSettingsSchema,
  })
  .partial()
  .strict()

export type OrganizationPatch = z.infer<typeof organizationPatchSchema>

/** Settings are merged key by key: a patch that names one key no longer erases the others (rate, remittance day, fiscal year). */
export function mergeSettings(current: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const base = current && typeof current === 'object' && !Array.isArray(current) ? (current as Record<string, unknown>) : {}
  return { ...base, ...patch }
}
