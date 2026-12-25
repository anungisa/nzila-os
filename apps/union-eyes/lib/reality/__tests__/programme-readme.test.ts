/** The programme page (docs/union-eyes/README.md) states what its sources state: the registry counts, the Step 2 flags and the gate. */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAPABILITY_REGISTRY } from '../capability-registry'

const DOCS = path.resolve(__dirname, '../../../../../docs/union-eyes')
const readme = readFileSync(path.join(DOCS, 'README.md'), 'utf8')
const register = JSON.parse(readFileSync(path.join(DOCS, 'step2/UE_STEP2_ACCEPTANCE_REGISTER.json'), 'utf8'))

describe('docs/union-eyes/README.md', () => {
  it('states the registry counts', () => {
    const real = CAPABILITY_REGISTRY.filter((entry) => entry.state === 'REAL').length
    expect(readme).toContain(`**${CAPABILITY_REGISTRY.length} entries, of which ${real} are \`REAL\`**`)
  })

  it('states the Step 2 flags of the acceptance register', () => {
    const yes = (value: boolean) => (value ? 'YES' : 'NO')
    const flags = {
      STEP_2_PLANNING_COMPLETE: yes(register.step2PlanningComplete),
      STEP_2_ENGINEERING_COMPLETE: yes(register.step2EngineeringComplete),
      STEP_2_ACCEPTED: yes(register.step2Accepted),
      'S2.02_PREIMAGE_COMPLETE': register.servingIdentity.preimageComplete,
      STAGING_GO: register.stagingGo,
      PRODUCTION_GO: register.productionGo,
    }
    for (const [flag, value] of Object.entries(flags)) expect(readme).toContain(`| \`${flag}\` | ${value} |`)
    expect(readme).toContain(register.step1.baselineSha)
  })

  it('states the gate of the current ruling', () => {
    const ruling = readFileSync(path.join(DOCS, 'reality-remediation/25_UE_SAAS_OPERATIONAL_READINESS_RERUN.md'), 'utf8')
    expect(ruling).toContain('NO_GO — RUNTIME_PROOF_REQUIRED')
    expect(readme).toContain('**`UE_SAAS_OPERATIONAL_READINESS` = `NO_GO — RUNTIME_PROOF_REQUIRED`.**')
    expect(register.ueSaasOperationalReadiness).toBe('NO_GO')
  })

  it('links only to files that exist', () => {
    const links = [...readme.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map((match) => match[1]!).filter((link) => !/^[a-z]+:/.test(link))
    expect(links.filter((link) => !existsSync(path.join(DOCS, link)))).toEqual([])
  })
})
