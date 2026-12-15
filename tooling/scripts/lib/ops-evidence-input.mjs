/** Accept current, repository-bound measured inputs; never renew old observations. */
export function qualifyOpsEvidenceInput(input, { now = Date.now(), repository, maxAgeDays = 7, kind } = {}) {
  // Operational metrics require their own measured collection time, not the timestamp
  // of a wrapper report which may have been regenerated from historical observations.
  const collectedAt = kind ? (input?.collected_at ?? null) : (input?.collected_at ?? input?._meta?.generated_at ?? null)
  const sourceRepository = input?.source?.repository ?? input?.repository ?? input?._meta?.repository ?? null
  const timestamp = Date.parse(collectedAt)
  let reason = null
  if (!input) reason = 'Input is absent; collect a current export.'
  else if (!Number.isFinite(timestamp)) reason = 'Input has no valid observation timestamp; collect a current export.'
  else if (timestamp > now) reason = 'Input observation is in the future; verify the source clock.'
  else if (now - timestamp > maxAgeDays * 86400000) reason = 'Input observation is stale; collect a current export.'
  else if (kind && !repository) reason = 'Current repository identity is unavailable; collect a repository-bound export.'
  else if (repository && sourceRepository !== repository) reason = 'Input is not bound to the current repository; collect its own export.'
  else if (kind === 'DORA' && input.window_days !== 30) reason = 'DORA export does not describe the current 30-day metric window.'
  else if (kind === 'cost') {
    const period = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(input.period ?? '')
    const periodStart = period ? Date.parse(period[1] + 'T00:00:00.000Z') : NaN
    const periodEnd = period ? Date.parse(period[2] + 'T23:59:59.999Z') : NaN
    if (!Number.isFinite(periodStart) || !Number.isFinite(periodEnd) ||
        new Date(periodStart).toISOString().slice(0, 10) !== period[1] ||
        new Date(periodEnd).toISOString().slice(0, 10) !== period[2] ||
        periodStart > periodEnd || periodEnd > now || now - periodEnd > 30 * 86400000) {
      reason = 'Cost export period is historical or invalid; no current cost source was collected.'
    }
  } else if (kind && kind !== 'DORA') reason = 'Unknown operational metric kind; evidence admission refused.'
  return { value: reason ? null : input, qualification: { collectedAt, sourceRepository, accepted: reason === null, reason } }
}
