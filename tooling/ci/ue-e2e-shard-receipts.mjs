/** Run-local E2E evidence. Missing, duplicate, failed or foreign receipts fail closed. */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const SHA = /^[a-f0-9]{40}$/
const REPOSITORY = 'anungisa/nzila-os'
const keys = ['version','kind','repository','headSha','headTree','runId','runAttempt','mode','shard','totalShards','status','outcomes','tests','observedAt']
const signInRefusal = 'A platform-tier title without platform eligibility cannot select a customer organization. The refusal is asserted at sign-in, so no journey exists to test.'
const noAssessmentTraversal = 'No test exists yet: the full seven-section continuity assessment is not covered in a browser. Only its first step and its telemetry privacy are.'
const roleNavigation = 'e2e/authenticated-role-navigation.spec.ts > UnionEyes authenticated role-centric navigation > '
const assessment = 'e2e/ocra-adaptive-flow.spec.ts > OCRA adaptive live flow — full traversal > '
/**
 * The only tests that may be skipped, each with its reason. A skip that is not here fails the gate, and so does an entry
 * that no longer skips. The list lives in this file because the staging admission pins this file's hash.
 */
export const REVIEWED_SKIPS = Object.freeze({
  [`${roleNavigation}platform: /dashboard redirects to centralized landing and role IA`]: signInRefusal,
  [`${roleNavigation}platform: mobile landing keeps nav and primary action reachable`]: signInRefusal,
  [`${roleNavigation}governance: /dashboard redirects to centralized landing and role IA`]: signInRefusal,
  [`${roleNavigation}governance: mobile landing keeps nav and primary action reachable`]: signInRefusal,
  [`${roleNavigation}governance: cross-role route /dashboard/claims/new is blocked`]: signInRefusal,
  'e2e/no-fsm-overexposure.spec.ts > No FSM overexposure in pilot-facing UX > governance: raw FSM terms are hidden across role journey': signInRefusal,
  'e2e/pilot-mode-gating.spec.ts > UnionEyes hard pilot-mode gating > platform: pilot excluded routes are hard-gated': signInRefusal,
  'e2e/pilot-mode-gating.spec.ts > UnionEyes hard pilot-mode gating > governance: pilot excluded routes are hard-gated': signInRefusal,
  'e2e/stakeholder-demo-journeys.spec.ts > UnionEyes stakeholder demo journeys > governance demo path is explainability-safe and non-surveillance': signInRefusal,
  [`${assessment}small local union: consent → org context → adaptive card → submit`]: noAssessmentTraversal,
  [`${assessment}federated national union: distinct band assignment + distinct routed count`]: noAssessmentTraversal,
  [`${assessment}healthcare authority — adaptive card reflects healthcare exposure band`]: noAssessmentTraversal,
  [`${assessment}resume mid-flow restores adaptive context`]: noAssessmentTraversal,
  [`${assessment}corrupted persisted state falls back to consent step gracefully`]: noAssessmentTraversal,
})
const exact = (value, expected) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join('|') === [...expected].sort().join('|')
const positive = value => Number.isSafeInteger(value) && value > 0

function identity(expected) {
  if (expected.repository !== REPOSITORY || !SHA.test(expected.headSha ?? '') || !SHA.test(expected.headTree ?? '') || !positive(expected.runId) || !positive(expected.runAttempt) || !['synthetic-pr','canonical-main'].includes(expected.mode)) throw new Error('Invalid frozen E2E identity')
}

/** Read what Playwright really ran and skipped. `null` means there is no result list, which can never pass. */
export function summarizeTests(report) {
  if (!report || !Array.isArray(report.suites)) return null
  const skipped = []
  let executed = 0
  const walk = (suite, titles) => {
    for (const spec of suite.specs ?? []) for (const entry of spec.tests ?? []) {
      if (entry.status === 'skipped') skipped.push([spec.file ?? suite.file, ...titles, spec.title].join(' > '))
      else executed += 1
    }
    for (const child of suite.suites ?? []) walk(child, [...titles, child.title])
  }
  for (const file of report.suites) walk(file, [])
  return { executed, skipped: skipped.sort() }
}

function validTests(tests) {
  return exact(tests, ['executed','skipped']) && positive(tests.executed) && Array.isArray(tests.skipped) && tests.skipped.every(name => typeof name === 'string' && name.length > 0) && new Set(tests.skipped).size === tests.skipped.length
}

/** Every skip must be on the reviewed list, and every reviewed entry must still be a skip. */
export function requireReviewedSkips(skipped, reviewed = REVIEWED_SKIPS) {
  const unlisted = skipped.filter(name => !Object.hasOwn(reviewed, name))
  if (unlisted.length) throw new Error(`Skipped tests that nobody reviewed: ${unlisted.join('; ')}`)
  const stale = Object.keys(reviewed).filter(name => !skipped.includes(name))
  if (stale.length) throw new Error(`Reviewed skips that no longer skip; remove them from the list: ${stale.join('; ')}`)
}

export function createWorkerReceipt(input) {
  identity(input)
  if (!Number.isInteger(input.shard) || input.shard < 1 || input.shard > 4 || !exact(input.outcomes, ['job','build','playwright','performance'])) throw new Error('Invalid shard identity/outcomes')
  const performance = input.mode === 'synthetic-pr' && input.shard === 1 ? 'success' : 'not-required'
  const passed = input.outcomes.job === 'success' && input.outcomes.build === 'success' && input.outcomes.playwright === 'success' && input.outcomes.performance === performance && validTests(input.tests)
  const receipt = Object.fromEntries(['repository','headSha','headTree','runId','runAttempt','mode','shard'].map(key => [key,input[key]]))
  return { version: 2, kind: 'ue-e2e-worker', ...receipt, totalShards: 4, status: passed ? 'success' : 'failure', outcomes: { ...input.outcomes }, tests: input.tests ? { executed: input.tests.executed, skipped: [...input.tests.skipped] } : null, observedAt: new Date().toISOString() }
}

export function validateShardReceipts(receipts, expected, reviewed = REVIEWED_SKIPS) {
  identity(expected)
  if (!Array.isArray(receipts) || receipts.length !== 4) throw new Error('Exactly four Union Eyes shard receipts required')
  const shards = new Set()
  for (const receipt of receipts) {
    if (!exact(receipt, keys) || receipt.version !== 2 || receipt.kind !== 'ue-e2e-worker' || receipt.totalShards !== 4 || !Number.isInteger(receipt.shard) || receipt.shard < 1 || receipt.shard > 4 || shards.has(receipt.shard)) throw new Error('Missing, duplicate or unexpected Union Eyes shard')
    shards.add(receipt.shard)
    for (const name of ['repository','headSha','headTree','runId','runAttempt','mode']) if (receipt[name] !== expected[name]) throw new Error(`Foreign E2E receipt identity: ${name}`)
    if (!exact(receipt.outcomes, ['job','build','playwright','performance']) || receipt.status !== 'success' || createWorkerReceipt({ ...expected, shard: receipt.shard, outcomes: receipt.outcomes, tests: receipt.tests }).status !== 'success') throw new Error(`Union Eyes shard did not pass: ${receipt.shard}`)
    const observed = Date.parse(receipt.observedAt)
    if (!Number.isFinite(observed) || observed > Date.now() + 5 * 60 * 1000) throw new Error('Invalid shard observation time')
  }
  requireReviewedSkips(receipts.flatMap(receipt => receipt.tests.skipped), reviewed)
  return { version: 2, kind: 'ue-e2e-aggregate', ...expected, status: 'success', workers: receipts.slice().sort((a,b) => a.shard-b.shard) }
}

export const artifactName = (expected, shard) => `ue-e2e-worker-${expected.runId}-${expected.runAttempt}-${shard}`

export function requireMatrixSuccess(result) {
  if (result !== 'success') throw new Error('Selected E2E matrix did not complete successfully, including job cleanup')
}

export function readShardReceipts(directory, expected) {
  identity(expected)
  const names = fs.readdirSync(directory)
  const wanted = [1,2,3,4].map(shard => artifactName(expected,shard))
  if (names.length !== 4 || wanted.some(name => !names.includes(name))) throw new Error('Missing or unexpected run-local shard artifacts')
  const receipts = wanted.map((name,index) => {
    const folder = path.join(directory,name)
    const stat = fs.lstatSync(folder)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid shard artifact directory')
    const files = fs.readdirSync(folder)
    if (files.length !== 1 || files[0] !== 'receipt.json') throw new Error('Each shard artifact must contain exactly one receipt')
    const file = path.join(folder,'receipt.json'), fileStat = fs.lstatSync(file)
    if (!fileStat.isFile() || fileStat.isSymbolicLink() || fileStat.size > 16384) throw new Error('Invalid shard receipt file')
    const receipt = JSON.parse(fs.readFileSync(file,'utf8'))
    if (receipt.shard !== index + 1) throw new Error('Artifact name and shard differ')
    return receipt
  })
  return validateShardReceipts(receipts,expected)
}

function readResults(file) {
  if (!file || !fs.existsSync(file)) return null
  return summarizeTests(JSON.parse(fs.readFileSync(file,'utf8')))
}

export function main(args = process.argv.slice(2), env = process.env) {
  const [mode,input,output] = args
  if (!['write','verify'].includes(mode) || !input || (mode === 'verify' ? args.length !== 3 : args.length !== 2)) throw new Error('Usage: ue-e2e-shard-receipts.mjs write <receipt.json> | verify <artifact-directory> <aggregate.json>')
  const git = (...flags) => execFileSync('git',flags,{encoding:'utf8'}).trim()
  const expected = { repository: env.GITHUB_REPOSITORY, headSha: env.UE_EXPECTED_HEAD, headTree: git('rev-parse','HEAD^{tree}'), runId: Number(env.GITHUB_RUN_ID), runAttempt: Number(env.GITHUB_RUN_ATTEMPT), mode: env.UE_E2E_MODE }
  identity(expected)
  if (git('rev-parse','HEAD') !== expected.headSha) throw new Error('E2E source checkout differs from frozen head')
  if (mode === 'verify') requireMatrixSuccess(env.UE_MATRIX_RESULT)
  const result = mode === 'write'
    ? createWorkerReceipt({ ...expected, shard: Number(env.UE_SHARD), outcomes: { job: env.UE_JOB_STATUS, build: env.UE_BUILD_OUTCOME, playwright: env.UE_PLAYWRIGHT_OUTCOME, performance: env.UE_PERFORMANCE_OUTCOME }, tests: readResults(env.UE_PLAYWRIGHT_RESULTS) })
    : readShardReceipts(input,expected)
  const file = mode === 'write' ? input : output
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify(result))
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main()
