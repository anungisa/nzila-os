/** Names what did not pass in a sanitized qualified-phase report: source-owned file, viewport and title, the closed outcome,
 * and the lines of our own test source where it stopped. Error text, steps, output and attachments stay in the private run
 * directory and are never read here. */
const OWN_FRAME = /^e2e\/[A-Za-z0-9._/-]+\.(?:ts|mjs):[1-9]\d{0,5}$/
const OUTCOMES = new Set(['expected', 'unexpected', 'flaky', 'skipped'])
const STATUSES = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted'])

export function phaseFailureSummary(report, limit = 40) {
  const failures = []
  const visit = (suite) => {
    for (const child of suite?.suites ?? []) visit(child)
    for (const spec of suite?.specs ?? []) for (const test of spec.tests ?? []) {
      const status = test.results?.[0]?.status
      if (test.status === 'expected' || (test.status === 'skipped' && test.expectedStatus === 'skipped')) continue
      const error = test.results?.[0]?.errors?.[0], at = (Array.isArray(error?.at) ? error.at : []).filter(frame => OWN_FRAME.test(frame)).slice(0, 4)
      failures.push(`[${test.projectName}] ${spec.file} › ${spec.title}: ${OUTCOMES.has(test.status) ? test.status : 'unknown'}/${STATUSES.has(status) ? status : 'not-run'}`
        + (at.length ? ` at ${at.join(' < ')}` : '') + (error?.timedOut === true ? ' (time ran out)' : ''))
    }
  }
  for (const suite of report?.suites ?? []) visit(suite)
  const { expected = 0, unexpected = 0, flaky = 0, skipped = 0 } = report?.stats ?? {}
  return [
    report ? `passed ${expected}, failed ${unexpected}, flaky ${flaky}, skipped ${skipped}` : 'no report was produced',
    ...failures.slice(0, limit),
    ...(failures.length > limit ? [`and ${failures.length - limit} more`] : []),
  ]
}
