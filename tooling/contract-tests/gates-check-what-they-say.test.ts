/**
 * Contract Test — a gate that passes has checked something.
 *
 * Each case runs the real checker on an input that must fail, or reads the
 * workflow that runs it. A gate that passes on an empty input, on a file that
 * does not exist, or whatever the upstream jobs returned, fails here.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { createPack, verifyPack } from '../ci/governance-evidence-pack'
import { buildPilotManifest, REQUIRED_GATES } from '../ci/pilot-evidence-manifest.mjs'
import { assessTrivyReport } from '../security/assert-trivy-scan.mjs'

const ROOT = join(__dirname, '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
type Step = { name?: string; id?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string>; 'continue-on-error'?: unknown; if?: string }
type Job = { name?: string; needs?: string | string[]; if?: string; steps: Step[] }
type Workflow = { on: Record<string, { branches?: string[] } | null>; jobs: Record<string, Job> }
const workflow = (name: string) => parse(read(`.github/workflows/${name}`)) as Workflow

const temporary: string[] = []
afterEach(() => { for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true }) })
const directory = () => { const path = mkdtempSync(join(tmpdir(), 'nzila-gate-')); temporary.push(path); return path }

describe('CUPE pilot workflow', () => {
  const pilot = workflow('cupe-pilot-readiness.yml')

  it('runs each named contract by the path of a file that exists', () => {
    const contracts = pilot.jobs['contract-tests']!.steps.filter((step) => step.name?.startsWith('Contract - '))
    expect(contracts.length).toBeGreaterThanOrEqual(7)
    for (const step of contracts) {
      const file = step.run?.match(/^pnpm exec vitest run --project contract-tests (tooling\/contract-tests\/[\w/-]+\.test\.ts)$/)?.[1]
      expect(file, `${step.name}: ${step.run}`).toBeTruthy()
      expect(existsSync(join(ROOT, file!)), `${step.name} names a missing file`).toBe(true)
      expect(step['continue-on-error']).toBeUndefined()
    }
  })

  it('scans the root lockfile and cannot pass on an empty or vulnerable report', () => {
    const steps = pilot.jobs['security-scans']!.steps
    const scan = steps.find((step) => step.uses?.startsWith('aquasecurity/trivy-action@'))!
    expect(scan.with).toMatchObject({ 'scan-type': 'fs', 'scan-ref': '.', format: 'json', output: 'trivy-pilot.json' })
    expect(scan.env?.TRIVY_LIST_ALL_PKGS).toBe('true')
    expect(steps.every((step) => step['continue-on-error'] === undefined)).toBe(true)
    expect(steps.at(-1)!.run).toBe('node tooling/security/assert-trivy-scan.mjs trivy-pilot.json --target pnpm-lock.yaml --severity CRITICAL')

    const packages = [{ Name: 'a', Version: '1.0.0' }]
    const assess = (Results: unknown) => assessTrivyReport({ Results }, { target: 'pnpm-lock.yaml', severities: ['CRITICAL'] })
    expect(assess(undefined).problems.join()).toContain('was not scanned')
    expect(assess([{ Target: 'other.lock', Packages: packages }]).ok).toBe(false)
    expect(assess([{ Target: 'pnpm-lock.yaml', Packages: [] }]).problems.join()).toContain('lists no packages')
    const planted = { VulnerabilityID: 'CVE-0000-0001', PkgName: 'a', InstalledVersion: '1.0.0', Severity: 'CRITICAL' }
    expect(assess([{ Target: 'pnpm-lock.yaml', Packages: packages, Vulnerabilities: [planted] }]).problems.join()).toContain('CVE-0000-0001')
    expect(assess([{ Target: 'pnpm-lock.yaml', Packages: packages }])).toMatchObject({ ok: true, problems: [] })
  })

  it('writes the gate results of the run, never a fixed verdict', () => {
    const job = pilot.jobs['artifact-generation']!
    expect([...(job.needs as string[])].sort()).toEqual([...REQUIRED_GATES].sort())
    expect(job.if).toContain('always()')
    expect(job.steps.some((step) => step.env?.PILOT_GATE_RESULTS === '${{ toJSON(needs) }}')).toBe(true)
    expect(read('.github/workflows/cupe-pilot-readiness.yml')).not.toMatch(/ready-for-pilot|"passed"/)

    const all = Object.fromEntries(REQUIRED_GATES.map((gate: string) => [gate, { result: 'success' }]))
    expect(buildPilotManifest(all, {}).status).toBe('all-gates-succeeded')
    for (const result of ['failure', 'cancelled', 'skipped']) {
      const manifest = buildPilotManifest({ ...all, 'security-scans': { result } }, {})
      expect(manifest.status).toBe('gates-not-all-successful')
      expect(manifest.gates['security-scans']).toBe(result)
    }
    expect(buildPilotManifest({}, {}).gates['unit-tests']).toBe('not-reported')
  })
})

describe('governance evidence packs', () => {
  const governance = workflow('nzila-governance.yml')

  it('fails on a missing or empty report, and on bytes changed after sealing', () => {
    const input = directory(), output = directory()
    const required = ['audit.json', 'sbom.json']
    expect(() => createPack(input, output, [], {})).toThrow('Name at least one required report')
    expect(() => createPack(input, output, required, {})).toThrow('Required report is missing: audit.json')
    writeFileSync(join(input, 'audit.json'), '{"advisories":{}}')
    writeFileSync(join(input, 'sbom.json'), '')
    expect(() => createPack(input, output, required, {})).toThrow('Required report is empty: sbom.json')
    writeFileSync(join(input, 'sbom.json'), '{"bomFormat":"CycloneDX"}')
    expect(createPack(input, output, required, {}).artifacts).toHaveLength(2)
    expect(verifyPack(input, output, required, {}).artifacts).toHaveLength(2)
    expect(() => verifyPack(input, output, ['audit.json'], {})).toThrow('does not match')
    writeFileSync(join(input, 'sbom.json'), '{"bomFormat":"changed"}')
    expect(() => verifyPack(input, output, required, {})).toThrow('does not match')
  })

  it('names the required artifacts and has no path that seals an empty list', () => {
    for (const name of ['ue-evidence', 'evidence-pack']) {
      const job = governance.jobs[name]!
      expect(job.needs, name).toEqual(expect.arrayContaining(['dependency-audit', 'sbom']))
      const runs = job.steps.map((step) => step.run ?? '').join('\n')
      expect(runs, name).not.toMatch(/\|\| (true|echo|\\)|"artifacts":\[\]|fallback/i)
      expect(job.steps.every((step) => step['continue-on-error'] === undefined), name).toBe(true)
    }
    const pack = governance.jobs['evidence-pack']!.steps.map((step) => step.run ?? '').filter((run) => run.includes('governance-evidence-pack.ts'))
    expect(pack).toHaveLength(2)
    for (const run of pack) expect(run.match(/--require \S+/g)).toEqual(['--require audit-report-high.json', '--require sbom.json', '--require gate-authority-map.json'])
    expect(read('.github/workflows/nzila-governance.yml')).toMatch(/UE_REQUIRED_EVIDENCE: >-\n\s+--require pnpm-audit-high\n\s+--require cyclonedx-sbom/)
  })

  it('does not count a skipped or cancelled evidence job as passed', () => {
    const summary = governance.jobs['governance-gate']!.steps.at(-1)!.run!
    expect(summary).not.toContain('== "failure"')
    for (const job of governance.jobs['governance-gate']!.needs as string[]) expect(summary).toContain(`needs.${job}.result }}" != "success"`)
  })
})

describe('tools named in public security statements', () => {
  it('CodeQL analyzes every pull request and push to main, and cannot be ignored', () => {
    const codeql = workflow('codeql.yml')
    expect(codeql.on.pull_request).toEqual({ branches: ['main'] })
    expect(codeql.on.push).toEqual({ branches: ['main'] })
    const steps = codeql.jobs.analyze!.steps
    expect(steps.every((step) => step['continue-on-error'] === undefined && step.if === undefined)).toBe(true)
    for (const step of steps) expect(step.uses, 'actions are pinned by commit').toMatch(/@[0-9a-f]{40}$/)
    expect(steps.map((step) => step.uses?.split('@')[0])).toEqual(expect.arrayContaining(['github/codeql-action/init', 'github/codeql-action/analyze']))
  })

  it('every workflow that pushes a Union Eyes image scans that image first and stops on CRITICAL', () => {
    const pushed: string[] = []
    for (const file of readdirSync(join(ROOT, '.github/workflows')).filter((name) => name.endsWith('.yml'))) {
      if (!read(`.github/workflows/${file}`).includes('--target union-eyes')) continue
      for (const job of Object.values(workflow(file).jobs)) {
        let scanned = false
        for (const step of job.steps ?? []) {
          if (step.uses?.startsWith('aquasecurity/trivy-action@') && step.with?.['image-ref']) {
            expect(step.with, `${file}: ${step.name}`).toMatchObject({ 'exit-code': '1', severity: 'CRITICAL' })
            expect(step['continue-on-error']).toBeUndefined()
            expect(step.if).toBeUndefined()
            scanned = true
          }
          if (/docker push/.test(step.run ?? '') && !/nzila-build-proof|\$IMAGE"|mirror/.test(step.run!)) {
            expect(step.run, `${file}: "${step.name}" builds and pushes in one step`).not.toMatch(/docker build /)
            expect(scanned, `${file}: "${step.name}" pushes an image that no step scanned`).toBe(true)
            pushed.push(`${file}: ${step.name}`)
            scanned = false
          }
        }
      }
    }
    expect(pushed).toHaveLength(8)
  })
})

describe('retired Union Eyes browser tests', () => {
  const app = 'apps/union-eyes/'
  const { retired } = JSON.parse(read(`${app}e2e/retired-specs.json`)) as {
    retired: Array<{ spec: string; test: string; reason?: string; coveredBy: Array<{ file: string; contains: string }> }>
  }

  it.each(retired.map((entry) => [`${entry.spec}: ${entry.test}`, entry] as const))('%s', (_name, entry) => {
    if (entry.coveredBy.length === 0) expect(entry.reason, 'a retired test without a replacement says why').toBeTruthy()
    for (const { file, contains } of entry.coveredBy) {
      expect(existsSync(join(ROOT, app, file)), file).toBe(true)
      expect(read(app + file)).toContain(contains)
    }
  })

  it('no test on the canonical lane waits for the seed-session flag that lane never sets', () => {
    const flagged = readdirSync(join(ROOT, app, 'e2e'))
      .filter((file) => file.endsWith('.spec.ts') && /PLAYWRIGHT_TEST_AUTH/.test(read(`${app}e2e/${file}`)))
    expect(flagged).toEqual([])
  })
})
