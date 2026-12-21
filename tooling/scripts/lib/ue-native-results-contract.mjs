/**
 * Acceptance contract for the Union Eyes native PostgreSQL job.
 *
 * The job runs the whole native Vitest project. This contract then proves that it actually did:
 *   - every native test file on disk appears in the results and passed (a file that did not run is a failure, so a new
 *     native test cannot silently go unrun);
 *   - no test failed, and the run reports success;
 *   - the only skipped tests are the ones named in ue-native-expected-skips.json, each with its reason, and each of
 *     those still skips (a stale entry would let the test skip again unnoticed once it can run).
 * A skip is recorded in the receipt as a skip. It is never counted as a pass.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

export const NATIVE_TEST_DIRECTORY = 'apps/union-eyes/db/__tests__'
// Must equal the include globs of apps/union-eyes/vitest.native.config.ts; the contract test compares them.
export const NATIVE_TEST_SUFFIXES = ['.postgres.test.ts', '.native.test.ts']
export const MINIMUM_NATIVE_FILES = 40

const normalise = (value) => String(value).replaceAll('\\', '/')
const isSkipped = (assertion) => ['pending', 'skipped', 'todo'].includes(assertion.status)
const sha256 = value => createHash('sha256').update(value).digest('hex')
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const commit = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
const postgres16 = value => Number.isInteger(value) && Math.floor(value / 10000) === 16
export const NATIVE_ADMISSION_SCHEMA = 'UE_NATIVE_CURRENT_ADMISSION/1'
export const NATIVE_ADMISSION_BINDING_SCHEMA = 'UE_NATIVE_CURRENT_ADMISSION_BINDING/1'

/** Read the same closed architecture pins as the native source producer. */
export function nativeImageFromSource(source, architecture) {
  const images = Object.fromEntries([...source.matchAll(/(arm64|x64):\s*['"](pgvector\/pgvector:0\.8\.1-pg16@sha256:[a-f0-9]{64})['"]/g)]
    .map(([, name, image]) => [name, image]))
  if (Object.keys(images).length !== 2 || !Object.hasOwn(images, architecture))
    throw new Error('Exact source-owned native architecture/image pins required')
  return images[architecture]
}

/** Complete physical/source observation checks only; this is not a native
 * result or execution-provenance verdict. Native-suite CI coordinates remain
 * checked by evaluateNativeAdmission; served execution verifies its own run. */
export function evaluateNativeObservation({ observation: observed, name = 'observation', sourceSha,
  expectedImage, sourcePlanFileSha256, sourcePlanDigest, sourceAssetFileSha256, emitterSha256 }) {
  const problems = [], require = (condition, message) => { if (!condition) problems.push(message) }
  require(commit(sourceSha), 'a complete candidate source SHA is required')
  for (const [key, value] of Object.entries({ sourcePlanFileSha256, sourcePlanDigest, sourceAssetFileSha256, emitterSha256 }))
    require(digest(value), 'a complete ' + key + ' digest is required')
  require(typeof expectedImage === 'string' && /^pgvector\/pgvector:0\.8\.1-pg16@sha256:[a-f0-9]{64}$/.test(expectedImage), 'the source-pinned native image is required')
  require(observed?.schema === NATIVE_ADMISSION_SCHEMA, `${name}: actual current-source admission observation is required`)
  require(observed?.source?.sha === sourceSha
    && observed?.source?.sourcePlanFileSha256 === sourcePlanFileSha256
    && observed?.source?.sourcePlanDigest === sourcePlanDigest
    && observed?.source?.sourceAssetFileSha256 === sourceAssetFileSha256
    && observed?.source?.emitterFileSha256 === emitterSha256, `${name}: source, plan, asset and emitter must match the candidate`)
  require(observed?.target?.database === 'ue_v2_clean_runtime'
    && /^[1-9][0-9]*$/.test(String(observed?.target?.databaseOid ?? ''))
    && typeof observed?.target?.serverStarted === 'string' && observed.target.serverStarted.length > 10
    && postgres16(observed?.target?.serverVersion), `${name}: measured canonical PostgreSQL16 target is required`)
  const docker = observed?.docker
  require(docker?.configImage === expectedImage && /^[a-f0-9]{64}$/.test(docker?.id ?? '')
    && /^sha256:[a-f0-9]{64}$/.test(docker?.imageId ?? '')
    && /^\/?ue-runtime-pg(?:-[a-z0-9-]{1,32})?$/.test(docker?.name ?? '')
    && docker?.mission === 'UE_DISPOSABLE_LOCAL_RUNTIME' && digest(docker?.ownerSha256)
    && docker?.running === true && docker?.oomKilled === false
    && docker?.hostIp === '127.0.0.1' && Number.isInteger(docker?.hostPort)
    && docker.hostPort >= 1024 && docker.hostPort <= 65535
    && docker.hostPort === observed?.target?.port
    && typeof docker?.startedAt === 'string' && docker.startedAt.length > 10,
  `${name}: measured pinned owned loopback container is required`)
  const postgres = observed?.postgres
  require(postgres16(postgres?.version) && postgres.version === observed?.target?.serverVersion
    && postgres?.vectorAvailableVersion === '0.8.1'
    && postgres?.bootstrapReceipt?.contract_version === '2.0'
    && postgres?.bootstrapReceipt?.source_digest === sourcePlanDigest
    && digest(postgres?.bootstrapReceipt?.catalog_digest)
    && digest(postgres?.observedCatalogueSha256), `${name}: actual bootstrap and complete catalogue observations are required`)
  const witness = observed?.witness
  require(witness?.version === 'UE_CANONICAL_CURRENT_SOURCE_WITNESS/1'
    && witness?.mode === 'CANONICAL_FRESH_CURRENT' && witness?.geometryProfile === 'FRESH_CURRENT'
    && witness?.sourcePlanDigest === sourcePlanDigest && digest(witness?.sourceInputsDigest)
    && digest(witness?.geometryProfileDigest) && digest(witness?.phaseDigest),
  `${name}: existing canonical current witness observation is required`)
  return { problems, independentlyVerifiedExecution: false }
}

/** Validate measured evidence and byte bindings, never establish execution from
 * a class label or an environment Boolean. The consumer must separately verify
 * hosted run/artifact provenance with the provider; these data are not a
 * substitute for that independent observation. No database query is executed.
 */
export function evaluateNativeAdmission({ receipt, before, after, sourceSha, resultsSha256,
  beforeSha256, afterSha256, expectedImage, sourcePlanFileSha256, sourcePlanDigest,
  sourceAssetFileSha256, emitterSha256 }) {
  const problems = []
  const require = (condition, message) => { if (!condition) problems.push(message) }
  require(commit(sourceSha), 'a complete candidate source SHA is required')
  for (const [name, value] of Object.entries({ resultsSha256, beforeSha256, afterSha256,
    sourcePlanFileSha256, sourcePlanDigest, sourceAssetFileSha256, emitterSha256 }))
    require(digest(value), `a complete ${name} digest is required`)
  require(typeof expectedImage === 'string' && /^pgvector\/pgvector:0\.8\.1-pg16@sha256:[a-f0-9]{64}$/.test(expectedImage), 'the source-pinned native image is required')
  require(receipt?.kind === 'UE-COMBINED-SCHEMA-NATIVE-PG' && receipt?.evidenceClass === 'NATIVE_POSTGRES'
    && receipt?.status === 'PASS', 'a successful native result receipt is required')
  require(receipt?.sourceSha === sourceSha && String(receipt?.postgresMajor) === '16', 'native receipt candidate and PostgreSQL16 must match')
  require(receipt?.resultsSha256 === resultsSha256, 'native receipt raw results digest must match')
  const binding = receipt?.nativeAdmission
  require(binding?.schema === NATIVE_ADMISSION_BINDING_SCHEMA, 'measured native admission binding is required')
  require(binding?.beforeSha256 === beforeSha256 && binding?.afterSha256 === afterSha256, 'both raw admission digests must match')
  require(isDeepStrictEqual(binding?.before, before) && isDeepStrictEqual(binding?.after, after), 'embedded admission observations must match their raw files')
  for (const [name, observed] of Object.entries({ before, after })) {
    problems.push(...evaluateNativeObservation({ observation: observed, name, sourceSha, expectedImage,
      sourcePlanFileSha256, sourcePlanDigest, sourceAssetFileSha256, emitterSha256 }).problems)
    const ci = observed?.ci
    if (ci?.kind === 'github-actions') {
      require(ci.repository === 'anungisa/nzila-os' && /^[1-9][0-9]*$/.test(ci.runId ?? '')
        && /^[1-9][0-9]*$/.test(ci.runAttempt ?? '') && commit(ci.workflowSha)
        && /^anungisa\/nzila-os\/\.github\/workflows\/ue-native-postgres\.yml@refs\//.test(ci.workflowRef ?? '')
        && ci.job === 'combined-schema' && ci.runnerEnvironment === 'github-hosted'
        && ci.runnerOs === 'Linux' && ['x64', 'arm64'].includes(ci.architecture)
        && ci.runnerArch === (ci.architecture === 'x64' ? 'X64' : 'ARM64'),
      `${name}: complete hosted native-job coordinates are required`)
      require(receipt?.runId === ci.runId && receipt?.runAttempt === ci.runAttempt,
        `${name}: native receipt must belong to the measured hosted run and attempt`)
    } else require(ci?.kind === 'owned-local' && ['x64', 'arm64'].includes(ci?.architecture), `${name}: explicit owned execution coordinates are required`)
  }
  require(isDeepStrictEqual(before?.source, after?.source), 'candidate source observations changed during native execution')
  require(isDeepStrictEqual(before?.target, after?.target), 'native target identity changed during execution')
  require(isDeepStrictEqual(before?.docker, after?.docker), 'owned native container identity changed during execution')
  require(isDeepStrictEqual(before?.postgres, after?.postgres), 'native server or catalogue changed during execution')
  require(isDeepStrictEqual(before?.ci, after?.ci), 'native execution coordinates changed during execution')
  require(before?.witness?.sourceInputsDigest === after?.witness?.sourceInputsDigest
    && before?.witness?.geometryProfileDigest === after?.witness?.geometryProfileDigest,
  'canonical source scope changed during native execution')
  return { problems, summary: { sourceSha, resultsSha256, postgresVersion: before?.postgres?.version,
    sourcePlanDigest, beforeSha256, afterSha256, independentlyVerifiedHostedProvenance: false } }
}

export function discoverNativeTestFiles(root, directory = NATIVE_TEST_DIRECTORY) {
  return readdirSync(resolve(root, directory), { withFileTypes: true })
    .filter((entry) => entry.isFile() && NATIVE_TEST_SUFFIXES.some((suffix) => entry.name.endsWith(suffix)))
    .map((entry) => entry.name)
    .sort()
}

export function evaluateNativeResults({ results, discovered, expectedSkips = [], minimumFiles = MINIMUM_NATIVE_FILES }) {
  const problems = []
  const suites = new Map()
  for (const suite of results.testResults ?? []) {
    const pathname = normalise(suite.name), file = pathname.split('/').pop()
    if (!discovered.includes(file)) problems.push(`an undiscovered native test file appears in results: ${file}`)
    if (!pathname.endsWith('/' + NATIVE_TEST_DIRECTORY + '/' + file)
      && pathname !== NATIVE_TEST_DIRECTORY + '/' + file)
      problems.push(`${file} results do not identify the source-owned native test directory`)
    if (suites.has(file)) problems.push(`${file} appears more than once in native results`)
    suites.set(file, suite)
  }
  const skippedByDesign = []
  const matchedSkips = new Set()
  let total = 0
  let passed = 0
  let failed = 0

  if (discovered.length < minimumFiles) problems.push(`only ${discovered.length} native test files were discovered; expected at least ${minimumFiles}`)
  if (results.success !== true) problems.push('the test run did not report success')

  for (const skip of expectedSkips) {
    if (!discovered.includes(skip.file)) problems.push(`expected skip names a file that does not exist: ${skip.file}`)
    if (!skip.reason || !String(skip.reason).trim()) problems.push(`expected skip has no reason: ${skip.file} :: ${skip.title}`)
  }

  for (const file of discovered) {
    const suite = suites.get(file)
    if (!suite) {
      problems.push(`${file} did not run`)
      continue
    }
    const assertions = suite.assertionResults ?? []
    if (suite.status !== 'passed') problems.push(`${file} did not pass (status ${suite.status})`)
    if (assertions.length === 0) problems.push(`${file} collected no tests`)
    for (const assertion of assertions) {
      total++
      if (assertion.status === 'passed') {
        passed++
      } else if (assertion.status === 'failed') {
        failed++
        problems.push(`${file} :: ${assertion.title} failed`)
      } else if (isSkipped(assertion)) {
        const index = expectedSkips.findIndex((skip) => skip.file === file && skip.title === assertion.title)
        if (index === -1) {
          problems.push(`${file} :: ${assertion.title} was skipped and is not an expected skip`)
        } else {
          matchedSkips.add(index)
          skippedByDesign.push({ file, title: assertion.title, reason: expectedSkips[index].reason })
        }
      } else {
        problems.push(`${file} :: ${assertion.title} has unrecognised status ${assertion.status}`)
      }
    }
  }

  expectedSkips.forEach((skip, index) => {
    if (!matchedSkips.has(index)) problems.push(`expected skip no longer skips, remove it from the list: ${skip.file} :: ${skip.title}`)
  })
  if (Number(results.numFailedTests ?? 0) !== failed) problems.push(`the run reports ${results.numFailedTests} failed tests, the files show ${failed}`)
  if (Number(results.numTotalTests ?? 0) !== total) problems.push(`the run reports ${results.numTotalTests} tests, the files show ${total}`)

  return { problems, summary: { files: discovered.length, total, passed, failed, skipped: skippedByDesign.length }, skippedByDesign }
}

export function buildReceipt({ summary, skippedByDesign }, env, nativeAdmission) {
  return {
    kind: 'UE-COMBINED-SCHEMA-NATIVE-PG',
    sourceSha: env.SOURCE_SHA,
    postgresMajor: env.PG_VERSION,
    runId: env.GITHUB_RUN_ID,
    runAttempt: env.GITHUB_RUN_ATTEMPT,
    files: summary.files,
    total: summary.total,
    passed: summary.passed,
    failed: summary.failed,
    skipped: summary.skipped,
    skippedByDesign,
    status: 'PASS',
    evidenceClass: 'NATIVE_POSTGRES',
    ...(nativeAdmission ? { resultsSha256: nativeAdmission.resultsSha256, nativeAdmission: nativeAdmission.nativeAdmission } : {}),
    limitation: 'Disposable synthetic native QA only; independent historical protocol fixtures remain separate from current canonical behavior, real-login, Azure immutable-audit, and staging acceptance',
  }
}

function option(argv, name) {
  const index = argv.indexOf(name)
  return index === -1 ? undefined : argv[index + 1]
}

export function run(argv, env, root = process.cwd()) {
  const resultsFile = option(argv, '--results')
  const receiptFile = option(argv, '--receipt')
  const skipsFile = option(argv, '--expected-skips')
  const beforeFile = option(argv, '--admission-before')
  const afterFile = option(argv, '--admission-after')
  if (!resultsFile || !receiptFile || !skipsFile || !beforeFile || !afterFile)
    throw new Error('usage: --results <file> --expected-skips <file> --receipt <file> --admission-before <file> --admission-after <file>')
  const resultBytes = readFileSync(resultsFile)
  const results = JSON.parse(resultBytes)
  const expectedSkips = JSON.parse(readFileSync(skipsFile, 'utf8')).skippedTests
  const evaluation = evaluateNativeResults({ results, discovered: discoverNativeTestFiles(root), expectedSkips })
  if (evaluation.problems.length > 0) {
    console.error(JSON.stringify({ problems: evaluation.problems, summary: evaluation.summary }, null, 2))
    return 1
  }
  const beforeBytes = readFileSync(beforeFile), afterBytes = readFileSync(afterFile)
  const before = JSON.parse(beforeBytes), after = JSON.parse(afterBytes)
  const planBytes = readFileSync(resolve(root, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'))
  const receipt = buildReceipt(evaluation, env, { resultsSha256: sha256(resultBytes), nativeAdmission: {
    schema: NATIVE_ADMISSION_BINDING_SCHEMA, beforeSha256: sha256(beforeBytes), afterSha256: sha256(afterBytes), before, after,
  } })
  const admission = evaluateNativeAdmission({ receipt, before, after, sourceSha: env.SOURCE_SHA,
    resultsSha256: sha256(resultBytes), beforeSha256: sha256(beforeBytes), afterSha256: sha256(afterBytes),
    expectedImage: nativeImageFromSource(readFileSync(resolve(root, 'apps/union-eyes/scripts/bootstrap-v2/native-postgres-image.ts'), 'utf8'), before?.ci?.architecture ?? process.arch),
    sourcePlanFileSha256: sha256(planBytes), sourcePlanDigest: sha256(JSON.stringify(JSON.parse(planBytes))),
    sourceAssetFileSha256: sha256(readFileSync(resolve(root, 'apps/union-eyes/db/auth/current-admission-source-contract.json'))),
    emitterSha256: sha256(readFileSync(resolve(root, 'tooling/scripts/capture-ue-native-admission.mts'))),
  })
  if (admission.problems.length) {
    console.error(JSON.stringify(admission, null, 2))
    return 1
  }
  mkdirSync(dirname(resolve(receiptFile)), { recursive: true })
  writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  process.stdout.write(JSON.stringify(evaluation.summary)+'\n')
  return 0
}

if (import.meta.url.startsWith('file:') && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = run(process.argv.slice(2), process.env)
