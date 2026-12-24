/** The Step 2 plan names every GitHub setting the staging workflows read (tooling/scripts/ue-v2-staging-settings-preflight.mjs). */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { missingSettings, requiredSettings, stagingWorkflows } from '../scripts/ue-v2-staging-settings-preflight.mjs'

const ROOT = resolve(__dirname, '../..')
const workflow = 'env:\n  R: ${{ secrets.SHARED }}\njobs:\n  a:\n    environment: stage\n    steps:\n      - env:\n          P: ${{ secrets.PASSWORD }}\n          I: ${{ vars.CLIENT }}\n          G: ${{ secrets.GITHUB_TOKEN }}\n'

describe('Union Eyes staging settings', () => {
  it('lists the same names in the plan as the workflows read', () => {
    const plan = readFileSync(join(ROOT, 'docs/union-eyes/step2/UE_STEP2_DEPLOYMENT_AND_DATA_PLAN.md'), 'utf8')
    const listed = [...plan.matchAll(/^\| (\S+) \| (secret|variable) \| `([A-Z0-9_]+)` \|$/gm)].map((match) => match.slice(1).join('|'))
    const required = requiredSettings(stagingWorkflows(ROOT)).map((entry) => `${entry.environment ?? 'repository'}|${entry.kind}|${entry.name}`)
    expect(required.length).toBeGreaterThan(15)
    expect(listed).toEqual(required)
  })

  it('reads names per environment and leaves the built-in token out', () => {
    expect(requiredSettings({ 'x.yml': workflow })).toEqual([
      { kind: 'secret', name: 'SHARED', environment: null, workflows: ['x.yml'] },
      { kind: 'secret', name: 'PASSWORD', environment: 'stage', workflows: ['x.yml'] },
      { kind: 'variable', name: 'CLIENT', environment: 'stage', workflows: ['x.yml'] },
    ])
  })

  it('accepts a repository name for an environment, and not the other way round', () => {
    const required = requiredSettings({ 'x.yml': workflow })
    expect(missingSettings(required, { '': { secret: ['SHARED', 'PASSWORD'], variable: ['CLIENT'] } })).toEqual([])
    expect(missingSettings(required, { stage: { secret: ['SHARED', 'PASSWORD'], variable: [] } }).map((entry) => entry.name)).toEqual(['SHARED', 'CLIENT'])
  })
})
