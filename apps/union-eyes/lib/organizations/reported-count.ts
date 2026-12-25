/**
 * A count the server reports for an organization, or a dash. The organization routes withhold member and claim counts from a caller who does not administer the organization,
 * and a withheld count is not zero.
 */
export const reportedCount = (value: number | null | undefined): number | string => (typeof value === 'number' ? value : '—')
