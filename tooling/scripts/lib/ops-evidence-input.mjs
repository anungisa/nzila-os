/** Accept current, repository-bound measured inputs; never renew old observations. */
export function qualifyOpsEvidenceInput(input, { now = Date.now(), repository, maxAgeDays = 7 } = {}) {
  const collectedAt = input?.collected_at ?? input?._meta?.generated_at ?? null
  const sourceRepository = input?.source?.repository ?? input?.repository ?? input?._meta?.repository ?? null
  const timestamp = Date.parse(collectedAt)
  let reason = null
  if (!input) reason = 'Input is absent; collect a current export.'
  else if (!Number.isFinite(timestamp)) reason = 'Input has no valid observation timestamp; collect a current export.'
  else if (timestamp > now) reason = 'Input observation is in the future; verify the source clock.'
  else if (now - timestamp > maxAgeDays * 86400000) reason = 'Input observation is stale; collect a current export.'
  else if (repository && sourceRepository !== repository) reason = 'Input is not bound to the current repository; collect its own export.'
  return { value: reason ? null : input, qualification: { collectedAt, sourceRepository, accepted: reason === null, reason } }
}
