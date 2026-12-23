/** Names what did not pass in a sanitized qualified-phase report: source-owned file, viewport and title, and the closed
 * outcome. Error text, steps, output and attachments stay in the private run directory and are never read here. */
const OUTCOMES = new Set(['expected', 'unexpected', 'flaky', 'skipped'])
const STATUSES = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted'])

export function phaseFailureSummary(report, limit = 40) {
  const failures = []
  const visit = (suite) => {
    for (const child of suite?.suites ?? []) visit(child)
    for (const spec of suite?.specs ?? []) for (const test of spec.tests ?? []) {
      const status = test.results?.[0]?.status
      if (test.status === 'expected' || (test.status === 'skipped' && test.expectedStatus === 'skipped')) continue
      failures.push(`[${test.projectName}] ${spec.file} › ${spec.title}: ${OUTCOMES.has(test.status) ? test.status : 'unknown'}/${STATUSES.has(status) ? status : 'not-run'}`)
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
