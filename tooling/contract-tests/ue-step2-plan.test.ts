import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('Union Eyes Step 2 planning package', () => {
  it('reconciles the frozen denominators without moving a release gate', () => {
    const result = spawnSync(process.execPath, ['tooling/scripts/ue-step2-plan-validate.mjs'], {
      cwd: join(__dirname, '..', '..'),
      encoding: 'utf8',
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('654 scope nodes')
    expect(result.stderr).toBe('')
  })

  it('names every upgrade transition that no CI run proves', () => {
    const root = join(__dirname, '..', '..')
    const plan = readFileSync(join(root, 'docs/union-eyes/step2/UE_STEP2_DEPLOYMENT_AND_DATA_PLAN.md'), 'utf8')
    const { skippedTests } = JSON.parse(readFileSync(join(root, 'tooling/scripts/lib/ue-native-expected-skips.json'), 'utf8')) as { skippedTests: Array<{ file: string }> }
    expect(skippedTests.length).toBeGreaterThan(0)
    expect(skippedTests.filter(({ file }) => !plan.includes(`apps/union-eyes/db/__tests__/${file}`))).toEqual([])
  })
})
