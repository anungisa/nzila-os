/** CI wrapper refusals only. No database, archive, key or signed result is produced. */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { parse as parseYaml } from 'yaml'
import { runOwnedRestoreCI, restorePublicArtifacts } from './run-ue-owned-restore.mjs'
const root = fileURLToPath(new URL('../../', import.meta.url))
describe('actual owned restore CI orchestration boundaries', () => {
  it('never selects the private signing key, raw auth archive or arbitrary output for upload', async () => {
    assert.deepEqual(restorePublicArtifacts, ['executed-restore.signed.json', 'operator-public.pem',
      'admission-before.json', 'admission-after.json', 'restore-process-receipt.json', 'failure.json'])
    await assert.rejects(runOwnedRestoreCI(['--artifact-dir', '/tmp/arbitrary-restore-output'], {}))
    await assert.rejects(runOwnedRestoreCI(['--receipt', '/tmp/fake-signed-result'], {}))
  })
  it('refuses local or unrelated hosted flags before creating keys or invoking the actual drill', async () => {
    const args = ['--artifact-dir', path.join(root, 'artifacts/ue-native-pg/restore')]
    await assert.rejects(runOwnedRestoreCI(args, {}), /anungisa CI context/)
    await assert.rejects(runOwnedRestoreCI(args, { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'different/repo',
      RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux' }), /anungisa CI context/)
  })
  it('requires actual restoration before HTTP phases and exposes its four inputs only to phase processes', () => {
    const job = parseYaml(readFileSync(path.join(root, '.github/workflows/ue-http-runtime.yml'), 'utf8')).jobs['v2-engineering-runtime']
    const runtime = job.steps.findIndex(step => step.id === 'qualified_runtime')
    const restore = job.steps.findIndex(step => step.id === 'owned_restore')
    const phases = job.steps.findIndex(step => step.run?.includes('ue-runtime-up.mjs phases'))
    assert.ok(runtime >= 0 && restore > runtime && phases > restore)
    assert.ok(job.steps[restore].run.includes('run-ue-owned-restore.mjs'))
    const keys = ['UE_RESTORE_DRILL_RECEIPT_FILE', 'UE_RESTORE_DRILL_PUBLIC_KEY_FILE', 'UE_RESTORE_DRILL_KEY_ID', 'UE_RESTORE_DRILL_OPERATOR']
    for (const key of keys) {
      assert.ok(job.steps[phases].env[key].includes('steps.owned_restore.outputs.'))
      assert.equal(job.env?.[key], undefined)
      for (let index = 0; index < job.steps.length; index++) if (index !== phases) assert.equal(job.steps[index].env?.[key], undefined)
    }
    assert.equal(job.steps[phases].if, "always() && steps.qualified_runtime.outcome == 'success'")
  })
  it('requires the actual PostgreSQL16 native drill without expanding the frozen predecessor skips', () => {
    const job = parseYaml(readFileSync(path.join(root, '.github/workflows/ue-native-postgres.yml'), 'utf8')).jobs['combined-schema']
    const drill = job.steps.filter(step => step.run?.includes('run-ue-owned-restore.mjs --artifact-dir'))
    assert.equal(drill.length, 1)
    assert.equal(drill[0].if, "matrix.pg == '16'")
    assert.ok(job.steps.some(step => step.run?.includes('/usr/lib/postgresql/16/bin/pg_restore --version')))
  })
})
