#!/usr/bin/env node
/**
 * One merge check for the Union Eyes qualification list (S2.01-REQUALIFY).
 *
 * The workflows on that list start only for some paths, so none of them can be a required check: a pull request that does not start one
 * would wait for it for ever. This check runs on every pull request, waits for the workflows of the exact head commit, and passes only
 * when each has passed. A source change under apps/union-eyes starts them all but one, so there a workflow that did not run is a refusal,
 * not a pass. The security design review starts on its own list of paths; it counts whenever it ran.
 *
 * It decides nothing about acceptance: it reports what GitHub recorded for that commit.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** The list of docs/union-eyes/step2/UE_STEP2_EXECUTION_ORDER.md, by workflow file. */
export const QUALIFICATION_WORKFLOWS = Object.freeze({
  'ci.yml': 'CI',
  'ue-full-regression.yml': 'Union Eyes Full Regression',
  'e2e.yml': 'E2E',
  'cupe-pilot-readiness.yml': 'CUPE Pilot Readiness Gates',
  'ue-native-postgres.yml': 'Native PostgreSQL Acceptance',
  'ue-http-runtime.yml': 'Disposable HTTP and Browser Acceptance',
  'ue-security-regression.yml': 'Security Regression',
  'security-design-review.yml': 'Security Design Review',
  'secret-scan.yml': 'Secret Scan',
  'codeql.yml': 'CodeQL',
  'ue-bootstrap-v2-provenance.yml': 'Bootstrap V2 Provenance',
  'publish-required-checks.yml': 'Publish required checks',
})
const SECURITY_REVIEW = 'security-design-review.yml'
/** These count wherever they ran, even if no source file under apps/union-eyes changed. */
const COUNT_WHEN_RUN = new Set(Object.keys(QUALIFICATION_WORKFLOWS).filter((file) => /^(ue-|cupe-)/.test(file)))
const PRODUCT_ROOT = 'apps/union-eyes/'

const fileOf = (run) => String(run.path ?? '').split('@')[0].split('/').at(-1)

/**
 * @param {{ changedPaths: string[], headSha: string, runs: Array<{ path: string, head_sha: string, run_number: number, status: string, conclusion: string | null }> }} input
 * @returns {{ state: 'not_applicable' | 'success' | 'waiting' | 'failure', passed: string[], waiting: string[], absent: string[], failed: string[] }}
 */
export function decide({ changedPaths, headSha, runs }) {
  const latest = new Map()
  for (const run of runs) {
    const file = fileOf(run)
    if (run.head_sha !== headSha || !(file in QUALIFICATION_WORKFLOWS)) continue
    if (!latest.has(file) || latest.get(file).run_number < run.run_number) latest.set(file, run)
  }
  // Markdown alone starts neither the browser nor the application workflows.
  const touchesProduct = changedPaths.some((path) => path.startsWith(PRODUCT_ROOT) && !path.endsWith('.md'))
  const expected = Object.keys(QUALIFICATION_WORKFLOWS).filter((file) => {
    if (file === SECURITY_REVIEW) return touchesProduct && latest.has(file)
    return touchesProduct || (COUNT_WHEN_RUN.has(file) && latest.has(file))
  })
  const answer = { passed: [], waiting: [], absent: [], failed: [] }
  for (const file of expected) {
    const run = latest.get(file)
    if (!run) answer.absent.push(file)
    else if (run.status !== 'completed') answer.waiting.push(file)
    else if (run.conclusion === 'success') answer.passed.push(file)
    else answer.failed.push(`${file} (${run.conclusion ?? 'no conclusion'})`)
  }
  const state = expected.length === 0 ? 'not_applicable'
    : answer.failed.length > 0 ? 'failure'
      : answer.waiting.length + answer.absent.length > 0 ? 'waiting'
        : 'success'
  return { state, ...answer }
}

async function runsAt(headSha) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repository, GITHUB_API_URL: api = 'https://api.github.com' } = process.env
  const runs = []
  for (let page = 1; ; page += 1) {
    const response = await fetch(`${api}/repos/${repository}/actions/runs?head_sha=${headSha}&event=pull_request&per_page=100&page=${page}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` },
    })
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
    const body = await response.json()
    runs.push(...body.workflow_runs)
    if (body.workflow_runs.length < 100) return runs
  }
}

async function main() {
  const headSha = process.env.PR_HEAD_SHA ?? ''
  if (!/^[0-9a-f]{40}$/.test(headSha)) throw new Error('PR_HEAD_SHA must be the full head commit')
  const changedPaths = readFileSync(process.env.UE_CHANGED_PATHS_FILE, 'utf8').split('\n').filter(Boolean)
  const interval = 60_000
  const deadline = Date.now() + Number(process.env.UE_WAIT_MINUTES ?? 340) * interval
  let unread = 0
  for (;;) {
    try {
      const answer = decide({ changedPaths, headSha, runs: await runsAt(headSha) })
      unread = 0
      console.log(JSON.stringify(answer))
      if (answer.state === 'success' || answer.state === 'not_applicable') return 0
      if (answer.state === 'failure') return 1
    } catch (error) {
      // An unreadable answer is not a result: ask again a few times, then refuse.
      unread += 1
      console.error(`The workflow runs could not be read (${unread}): ${error instanceof Error ? error.message : 'unknown error'}`)
      if (unread >= 10) return 1
    }
    if (Date.now() >= deadline) {
      console.error('The qualification workflows did not finish in time.')
      return 1
    }
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main()
