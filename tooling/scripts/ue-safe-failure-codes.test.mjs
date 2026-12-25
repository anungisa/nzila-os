import assert from 'node:assert/strict'
import { it } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { safeFailureCodes } from './ue-safe-failure-codes.mjs'

it('keeps only known codes, once each, and none of the text around them', () => {
  const log = 'Error: UE_ONE_KNOWN_CODE:12 for private-host.example\nUE_ONE_KNOWN_CODE SECRET_BASELINE_VALUE'
  assert.deepEqual(safeFailureCodes(log, code => code === 'UE_ONE_KNOWN_CODE'), ['UE_ONE_KNOWN_CODE'])
})
it('prints a committed code and withholds an unknown one from a real log file', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'ue-codes-')), log = path.join(directory, 'private.log')
  try {
    writeFileSync(log, `MANAGED_NATIVE_${'EFFECTIVE'}_PRIVILEGE_DRIFT:3 PRIVATE_${'ROW'}_VALUE_9931 person@example.test`)
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('./ue-safe-failure-codes.mjs', import.meta.url)), log], { encoding: 'utf8' })
    assert.equal(run.stdout, 'Recorded codes: MANAGED_NATIVE_EFFECTIVE_PRIVILEGE_DRIFT\n')
  } finally { rmSync(directory, { recursive: true }) }
})
