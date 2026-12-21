import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { buildClaimEvidenceMap, FROZEN_REQUIREMENTS_SHA256 } from './lib/ue-step2-claim-map.mjs'

const require = createRequire(import.meta.url)
const { CAPABILITY_REGISTRY } = require('../../apps/union-eyes/lib/reality/capability-registry') as typeof import('../../apps/union-eyes/lib/reality/capability-registry')

const args = process.argv.slice(2)
const names = ['--candidate', '--requirements', '--closure', '--out']
if (args.length !== 8 || names.some(name => args.filter(arg => arg === name).length !== 1) || args.some((arg, index) => index % 2 === 0 && !names.includes(arg)))
  throw Error('Use --candidate <commit> --requirements <canonical frozen JSON> --closure <canonical closure JSON> --out <derived map JSON>')
const option = (name: string): string => {
  const index = args.indexOf(name), value = args[index + 1]
  if (index < 0 || typeof value !== 'string' || !value || value.startsWith('--')) throw Error(`Missing ${name} value`)
  return value
}
const root = realpathSync(process.cwd())
const git = (...values: string[]) => execFileSync('git', ['--no-optional-locks', '-c', 'core.checkStat=minimal', '-c', 'core.trustctime=false', '-c', 'core.fsmonitor=false', ...values], { cwd: root, encoding: 'utf8', timeout: 30_000 })
const candidate = option('--candidate')
if (!/^[a-f0-9]{40}$/.test(candidate) || git('rev-parse', 'HEAD').trim() !== candidate || git('status', '--porcelain', '--untracked-files=all').trim())
  throw Error('An exact clean committed candidate is required; a generated map cannot qualify moving source')
const registryPath = 'apps/union-eyes/lib/reality/capability-registry.ts'
if (git('show', `${candidate}:${registryPath}`) !== readFileSync(path.join(root, registryPath), 'utf8')) throw Error('Registry differs from candidate')
const requirementBytes = readFileSync(option('--requirements'))
if (createHash('sha256').update(requirementBytes).digest('hex') !== FROZEN_REQUIREMENTS_SHA256)
  throw Error('The exact canonical frozen176 requirements are required; amendments require formal authority reconciliation')
const closureBytes = readFileSync(option('--closure'))
const requirements = JSON.parse(requirementBytes.toString('utf8'))
const closure = JSON.parse(closureBytes.toString('utf8'))
const map = buildClaimEvidenceMap({ candidate, registry: CAPABILITY_REGISTRY, requirements: requirements.requirements, closure,
  sourceExists: (relative: string) => existsSync(path.join(root, 'apps/union-eyes', relative)) })
const outputMap = { ...map, inputDigests: { registry: createHash('sha256').update(readFileSync(path.join(root, registryPath))).digest('hex'),
  frozenRequirements: createHash('sha256').update(requirementBytes).digest('hex'), closure: createHash('sha256').update(closureBytes).digest('hex') } }
const requestedOutput = path.resolve(option('--out'))
if (existsSync(requestedOutput)) throw Error('A fresh derived output is required')
const output = path.join(realpathSync(path.dirname(requestedOutput)), path.basename(requestedOutput))
if (output === root || output.startsWith(root + path.sep)) throw Error('Derived output must be outside the source checkout')
if ([realpathSync(option('--requirements')), realpathSync(option('--closure')), path.join(root, registryPath)].includes(output)) throw Error('Derived output cannot overwrite an authority input')
writeFileSync(output, JSON.stringify(outputMap, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ output, candidate, capabilities: map.capabilityCount, closureSourceStatus: map.closureSourceStatus, productionEvidenceEstablished: false }))
