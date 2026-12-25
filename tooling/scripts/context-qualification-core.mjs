// Local execution receipts cannot attest independent host, institutional or release authority.
export const REQUIRED_CHECKS = Object.freeze(['skills','regression','assurance','structure','knowledge'])
// validate-docs rewrites tracked reports (reports/doc-consistency.*), so it runs last: a check that changes the worktree stops every
// check after it, and no other required check may be lost behind it.
export const REPO_CHECKS = Object.freeze(['lint','typecheck','test-fast','governance-audit','validate-docs'])
/** Why a check did not pass. A timeout or a missing tool is an environment finding, not evidence that the candidate is defective. */
export const CHECK_OUTCOMES = Object.freeze(['PASSED','COMMAND_FAILED','TIMED_OUT','ENVIRONMENT_ERROR','GENERATED_ARTIFACTS','UNEXPECTED_MUTATION','UNBOUND_OUTPUT','TEST_COUNT_UNPROVEN','NOT_RUN'])
/**
 * Checks whose pass must be backed by an executed-test denominator parsed from their own output, not exit status alone.
 * `minimum` is the floor of executed tests: a suite silently dropped from the run lowers the count below it.
 */
export const TEST_DENOMINATORS = Object.freeze({ regression: Object.freeze({ format: 'tap', minimum: 91 }) })
/** Parses the node:test TAP summary. Returns null when the summary is absent or incomplete. */
export function parseTapSummary(output) {
  const field = name => { const m = new RegExp('^# ' + name + ' (\\d+)$', 'm').exec(output); return m ? Number(m[1]) : null }
  const counts = Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(n => [n, field(n)]))
  return Object.values(counts).every(v => v !== null) ? counts : null
}
/** A denominator proves the run only when every counted test executed and passed, at or above the declared floor. */
export function denominatorProven(counts, minimum) {
  return Boolean(counts) && counts.tests >= minimum && counts.pass === counts.tests &&
    counts.fail === 0 && counts.cancelled === 0 && counts.skipped === 0 && counts.todo === 0
}
/**
 * Tracked outputs a repository check is known to regenerate, with the generator that writes them. A change confined to its own
 * check's declared outputs is recorded and reconciled (the candidate's committed copies are stale; the check does not pass);
 * any other change to the worktree is an unexplained mutation that stops the run. `rerun` marks generators cheap enough to run
 * a second time to test for a fixed point.
 */
export const GENERATED_ARTIFACTS = Object.freeze([
  Object.freeze({check:'test-fast', pattern:/^artifacts\/ue-v2-[a-z0-9-]+\.json$/, generator:'apps/union-eyes/scripts/bootstrap-v2 (local-vault-fixture, production-key-authority) receipt tests', rerun:false}),
  Object.freeze({check:'validate-docs', pattern:/^reports\/doc-consistency\.(?:json|md)$/, generator:'packages/platform-validation/src/doc-consistency.ts', rerun:true}),
  // governance:audit chains validate:docs, ownership:audit, docs:index, release:audit, release:secrets:audit and repo:audit.
  Object.freeze({check:'governance-audit', pattern:/^(?:reports\/(?:doc-consistency\.(?:json|md)|documentation-index\.json|ownership-registry\.json|release-governance-audit\.json|release-secret-audit\.json|repo-excellence-audit\.(?:json|md))|docs\/(?:documentation-index\.md|ops\/ownership-registry\.md|ops\/release-governance\/release-governance-audit\.md))$/, generator:'scripts/{docs/build-docs-index,build-ownership-registry,release/generate-governance-audit,release/audit-secrets,repo/build-excellence-audit}.ts and doc-consistency.ts', rerun:false}),
])
/** Splits a check's worktree changes into its own declared generated outputs and everything else. */
export function reconcileGenerated(check, changes) {
  const declared = GENERATED_ARTIFACTS.filter(g => g.check === check)
  const generated = [], unexpected = []
  for (const change of changes) {
    const rule = change.tracked && change.after !== null ? declared.find(g => g.pattern.test(change.path)) : undefined
    ;(rule ? generated : unexpected).push(rule ? {...change, generator: rule.generator} : change)
  }
  return {generated, unexpected, rerunnable: declared.some(g => g.rerun)}
}
/** Classifies one finished command: exit status, spawn error, signal, output binding and worktree effect. */
export function classifyCheck({exitCode, errorCode = null, signal = null, bound = true, changedPaths = [], unexpectedPaths = changedPaths, counted = true}) {
  if (errorCode === 'ETIMEDOUT' || signal === 'SIGKILL' && exitCode === null) return 'TIMED_OUT'
  if (errorCode) return 'ENVIRONMENT_ERROR'
  if (unexpectedPaths.length) return 'UNEXPECTED_MUTATION'
  if (exitCode !== 0) return 'COMMAND_FAILED'
  if (!bound) return 'UNBOUND_OUTPUT'
  if (!counted) return 'TEST_COUNT_UNPROVEN'
  if (changedPaths.length) return 'GENERATED_ARTIFACTS'
  return 'PASSED'
}
const oid = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
export function summarizeQualification({candidate, finalHead, initialClean, finalClean, checks, repoChecks = false}) {
  if (!oid(candidate) || !oid(finalHead) || typeof initialClean !== 'boolean' || typeof finalClean !== 'boolean' || typeof repoChecks !== 'boolean' || !Array.isArray(checks)) throw Error('Invalid qualification input')
  const required = [...REQUIRED_CHECKS, ...(repoChecks ? REPO_CHECKS : [])]
  const indexed = new Map()
  for (const check of checks) {
    if (!check || !required.includes(check.id) || indexed.has(check.id) || !['PASS','FAIL','NOT_RUN'].includes(check.status)) throw Error('Invalid or duplicate check')
    if (check.status === 'PASS' && (check.exitCode !== 0 || check.candidate !== candidate)) throw Error('Unbound passing check')
    if (check.outcome !== undefined && (!CHECK_OUTCOMES.includes(check.outcome) || (check.status === 'PASS') !== (check.outcome === 'PASSED') || (check.status === 'NOT_RUN') !== (check.outcome === 'NOT_RUN')))
      throw Error('Check outcome contradicts its status')
    indexed.set(check.id, check)
  }
  const missing = required.filter(id => !indexed.has(id) || indexed.get(id).status === 'NOT_RUN')
  const failed = required.filter(id => indexed.get(id)?.status === 'FAIL')
  const reasons = []
  if (!initialClean || !finalClean) reasons.push('WORKTREE_NOT_CLEAN')
  if (candidate !== finalHead) reasons.push('CANDIDATE_CHANGED')
  const outcomes = Object.fromEntries(CHECK_OUTCOMES.map(o => [o, required.filter(id => indexed.get(id)?.outcome === o)]).filter(([, ids]) => ids.length))
  if (outcomes.COMMAND_FAILED || failed.some(id => indexed.get(id).outcome === undefined)) reasons.push('CHECK_FAILED')
  if (outcomes.TIMED_OUT) reasons.push('CHECK_TIMED_OUT')
  if (outcomes.ENVIRONMENT_ERROR) reasons.push('ENVIRONMENT_FAILURE')
  if (outcomes.GENERATED_ARTIFACTS) reasons.push('GENERATED_ARTIFACTS_CHANGED')
  if (outcomes.UNEXPECTED_MUTATION) reasons.push('UNEXPECTED_WORKTREE_MUTATION')
  if (outcomes.UNBOUND_OUTPUT) reasons.push('OUTPUT_NOT_CANDIDATE_BOUND')
  if (outcomes.TEST_COUNT_UNPROVEN) reasons.push('TEST_DENOMINATOR_NOT_PROVEN')
  if (missing.length) reasons.push('CHECK_NOT_RUN')
  const localExecution = reasons.length ? failed.length || !initialClean || !finalClean || candidate !== finalHead ? 'FAIL' : 'INCOMPLETE' : 'PASS'
  return {candidate, finalHead, initialClean, finalClean, localExecution, qualification:'NOT_PROVEN', authority:'discovery-only', executionAllowed:false, missing, failed, reasons, outcomes,
    repoChecks:repoChecks?'REQUESTED':'NOT_RUN',
    outstanding:['INDEPENDENT_HOST_WALKS','OWNER_AND_INSTITUTIONAL_DISPOSITION','BASELINE_AGENT_MEASUREMENTS','HOSTED_AND_REQUIRED_REPOSITORY_GATES','GOVERNED_ACCEPTANCE'],
    note:'Passing local commands is not semantic, runtime, hosted or institutional qualification. No receipt grants permission to merge, release or execute.'}
}
