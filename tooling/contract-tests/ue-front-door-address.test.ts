import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Counting a front door that a caller can go around lets the caller type the address the front door would have vouched for, and with
 * it choose the bucket of a rate limit or sign an audit entry with somebody else's address. A deployment that counts two proxies
 * therefore either makes the front door the only way in, or gives the application the identifier it recognizes the front door by.
 */
const read = (path: string) => readFileSync(join(__dirname, '..', '..', path), 'utf8')

describe('no Union Eyes deployment counts a front door that can be gone around', () => {
  it('the legacy template, whose ingress is public, counts it only with its identifier', () => {
    const template = read('apps/union-eyes/infra/environments/union-eyes-env.bicep')
    expect(template).toMatch(/external: true/)
    expect(template).toContain("{ name: 'TRUSTED_PROXY_HOPS', value: isProd && !empty(frontDoorId) ? '2' : '1' }")
    expect(template).toContain("{ name: 'TRUSTED_FRONT_DOOR_ID', value: frontDoorId }")
  })

  it('the deployment workflow never sets two proxies without the identifier', () => {
    const lines = read('.github/workflows/deploy-union-eyes.yml').split('\n').filter((line) => /TRUSTED_PROXY_HOPS=(?!1\b)/.test(line))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('"TRUSTED_FRONT_DOOR_ID=$FRONT_DOOR_ID"')
  })

  it('the current template, which counts two in production, has an ingress no caller reaches directly there', () => {
    expect(read('infrastructure/bicep/ue-v2/modules/apps.bicep')).toContain("{ name: 'TRUSTED_PROXY_HOPS', value: deploymentEnvironment == 'prod' ? '2' : '1' }")
    const main = read('infrastructure/bicep/ue-v2/main.bicep')
    expect(main).toMatch(/internal: acaInternal/)
    expect(main).toContain("param acaInternal bool = env == 'prod'")
  })
})
