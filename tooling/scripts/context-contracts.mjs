#!/usr/bin/env node
// Product/object discovery and policy parity; never an authorization or readiness check.
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { candidateCache, toolDigest } from './context-cache.mjs'

const CATALOG = 'governance/portfolio/product-catalog.json'
const PORTFOLIO = 'governance/portfolio/README.md'
const REGISTRY = 'packages/platform-contracts/src/registry.ts'
const regular = entry => ['100644', '100755'].includes(entry?.mode)
const validId = value => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
const unique = values => [...new Set(values)]
const INVENTORY_TOOL = ['./context-inventory.mjs', './context-structure-core.mjs']

export function rootParity(entries) {
  const a = entries.get('AGENTS.md'), b = entries.get('CLAUDE.md')
  if (!regular(a) || !regular(b)) return 'MISSING_OR_NONREGULAR'
  return a.sha === b.sha && a.mode === b.mode ? 'MATCH' : 'DIVERGED'
}

export function deriveContracts(inventory, entries) {
  for (const path of [CATALOG, PORTFOLIO, REGISTRY]) {
    if (!regular(entries.get(path))) throw new Error('Missing canonical source: ' + path)
  }
  const byPath = new Map(inventory.graph.nodes.map(node => [node.path, node.name]))
  const productIds = new Set()
  const contracts = inventory.portfolio.map(product => {
    const id = product.id
    if (!validId(id) || productIds.has(id)) throw new Error('Invalid or duplicate product ID')
    productIds.add(id)
    const path = 'apps/' + id + '/package.json'
    const packageName = byPath.get(path)
    if (Boolean(packageName) !== product.directAppMatch) throw new Error('Inconsistent workspace binding: ' + id)
    const explicit = product.routing === 'EXPLICIT' ? product.sources : []
    const local = ['AGENTS.md', 'CONTEXT.md', 'README.md', 'package.json'].map(file => 'apps/' + id + '/' + file).filter(p => regular(entries.get(p)))
    const sources = unique([...explicit, PORTFOLIO, CATALOG, REGISTRY, ...local])
    for (const source of sources) if (!regular(entries.get(source))) throw new Error('Missing product source: ' + source)
    return { id, purpose: 'Resolve product context and local policy; reconcile canonical registry and current evidence', sources,
      workspace: packageName ? { path, packageName } : null,
      engineReferences: inventory.engines.filter(e => e.consumers.includes(id)).map(e => e.id).sort(),
      declaredImpact: packageName ? inventory.reverseImpact.find(r => r.workspace === packageName)?.affected ?? null : null,
      binding: packageName ? 'MANIFEST_OBSERVED' : 'UNBOUND', routeOrigin: product.routing,
      registryReconciliation: 'REVIEW_REQUIRED', qualification: 'NOT_PROVEN' }
  })
  return { contracts, uncataloguedApps: inventory.uncataloguedApps, rootPolicyParity: rootParity(entries), authority: 'discovery-only', qualification: 'NOT_PROVEN' }
}

/** One git process for every source size and every ancestor policy, instead of one per path. */
export function batchSizes(cwd, commit, sources, entries) {
  const paths = unique(sources.flatMap(source => source.split('/').map((_, i, parts) => i === parts.length - 1 ? source : parts.slice(0, i + 1).join('/') + '/AGENTS.md')).concat(sources.flatMap(source => source.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/') + '/CLAUDE.md'))))
    .filter(path => regular(entries.get(path)))
  const out = execFileSync('git', ['cat-file', '--batch-check=%(objectname) %(objectsize)'], { cwd, encoding: 'utf8', input: paths.map(path => commit + ':' + path).join('\n') + '\n', maxBuffer: 16 * 1024 * 1024 })
  const lines = out.trim().split('\n'), sizes = new Map()
  if (lines.length !== paths.length) throw new Error('Batched size read mismatch')
  for (const [i, line] of lines.entries()) {
    const [sha, size] = line.split(' ')
    if (sha !== entries.get(paths[i]).sha || !/^\d+$/.test(size ?? '')) throw new Error('Batched size identity mismatch: ' + paths[i])
    sizes.set(paths[i], Number(size))
  }
  return sizes
}

export async function inspectProducts(cwd, selector, ref = 'HEAD', host = 'generic') {
  if ((selector !== '--all' && !validId(selector)) || typeof ref !== 'string' || ref.startsWith('-')) throw new Error('Invalid product or ref')
  if (!['generic', 'claude'].includes(host)) throw new Error('Unsupported host')
  const { run, parseTree } = await import('./context-inventory.mjs')
  const { makePlan } = await import('./context-plan.mjs')
  const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 })
  const resolved = git(['rev-parse', '--verify', ref + '^{commit}']).trim()
  // The inventory is a pure function of the commit and its own tool sources, so it is reused only for exactly those.
  const cache = candidateCache({ commit: resolved, namespace: 'inventory', tool: toolDigest(INVENTORY_TOOL.map(file => fileURLToPath(new URL(file, import.meta.url)))) })
  const inventory = cache.get() ?? cache.set(run(cwd, resolved))
  const commit = inventory.commit
  if (commit !== resolved) throw new Error('Inventory commit mismatch')
  const entries = parseTree(git(['ls-tree', '-r', '-z', '--full-tree', commit]))
  const report = deriveContracts(inventory, entries)
  if (selector === '--all') return { schemaVersion: 1, commit, ...report }
  const contract = report.contracts.find(c => c.id === selector)
  if (!contract) throw new Error('Unknown catalog product: ' + selector)
  const sizes = batchSizes(cwd, commit, contract.sources.concat(['AGENTS.md', 'CLAUDE.md', 'docs/context-architecture/AGENTS.md']), entries)
  const plan = makePlan({ route: contract, entries, host, sizeOf: path => sizes.get(path) ?? Number(git(['cat-file', '-s', commit + ':' + path]).trim()) })
  return { schemaVersion: 1, commit, rootPolicyParity: report.rootPolicyParity, contract, plan, authority: 'discovery-only', qualification: 'NOT_PROVEN' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length < 3 || process.argv.length > 5) throw new Error('Usage: node tooling/scripts/context-contracts.mjs <product-id|--all> [ref] [generic|claude]')
    const report = await inspectProducts(process.cwd(), ...process.argv.slice(2))
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    if (report.rootPolicyParity !== 'MATCH') process.exitCode = 2
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
