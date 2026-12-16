/** Read-only existing-object verification. This does not enroll, sign, upload, rotate, settle or verify ledger provenance. */
import { execFileSync } from 'node:child_process'
import { openSync, closeSync, fstatSync, readSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { MAX_LEDGER_INPUT_BYTES, readbackExitCode, verifyProviderReadback } from './lib/nar-provider-verification.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

async function main() {
  let values
  try {
    ({ values } = parseArgs({ options: {
      input: { type: 'string' }, candidate: { type: 'string' }, output: { type: 'string' },
    }, strict: true, allowPositionals: false }))
  } catch { throw new Error('INVALID_ARGUMENTS') }
  if (!values.input || !path.isAbsolute(values.input) || !/^[a-f0-9]{40}$/.test(values.candidate ?? '')) throw new Error('ABSOLUTE_INPUT_AND_EXACT_CANDIDATE_REQUIRED')
  if (values.output && !path.isAbsolute(values.output)) throw new Error('ABSOLUTE_PRIVATE_OUTPUT_REQUIRED')
  const candidate = values.candidate
  const assertCandidate = async () => {
    if (git(['rev-parse', 'HEAD']) !== candidate || git(['status', '--porcelain=v1', '--untracked-files=all']) !== '') {
      throw new Error('CANDIDATE_NOT_EXACT_CLEAN')
    }
  }
  // Refuse before loading credentials or provider clients. A moving candidate is never qualification.
  await assertCandidate()
  const fd = openSync(values.input, 'r')
  let bytes: Buffer
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_LEDGER_INPUT_BYTES) throw new Error('LEDGER_INPUT_INVALID')
    const bounded = Buffer.alloc(stat.size + 1)
    let length = 0
    while (length < bounded.length) {
      const count = readSync(fd, bounded, length, bounded.length - length, null)
      if (count === 0) break
      length += count
    }
    if (length !== stat.size) throw new Error('LEDGER_INPUT_CHANGED_DURING_READ')
    bytes = bounded.subarray(0, length)
  } finally { closeSync(fd) }
  const { verifyNarRecord, verifyNarAzureObject } = await import('../../packages/nar/src/index.ts')
  const receipt = await verifyProviderReadback({ bytes, candidateSha: candidate }, {
    assertCandidate,
    verifySeal: verifyNarRecord,
    verifyObject: verifyNarAzureObject,
  })
  const output = JSON.stringify({ ...receipt, observedAt: new Date().toISOString(), providerReadPolicy: {
    immutabilityModeRequired: 'Locked',
    legalHoldRequired: (process.env.NAR_LEGAL_HOLD ?? 'true').toLowerCase() === 'true',
    retentionDeadlineSource: 'SEALED_INPUT_STORAGE_REFERENCE_WHEN_VERIFIED',
    objectLocationSource: 'EXACT_CONFIGURED_ACCOUNT_CONTAINER_RECORD_PATH',
  } }) + '\n'
  if (values.output) writeFileSync(values.output, output, { flag: 'wx', mode: 0o600 })
  process.stdout.write(output)
  process.exitCode = readbackExitCode(receipt.status)
}
main().catch(() => {
  // Never emit input, provider diagnostics, credentials or an untrusted exception message.
  process.stdout.write(JSON.stringify({ status: 'invalid', stage: 'admission', code: 'READBACK_ADMISSION_OR_INPUT_FAILED', providerWritePerformed: false }) + '\n')
  process.exitCode = 2
})
