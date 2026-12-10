import { realpathSync, statSync, statfsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const GiB = 1024 ** 3
const floors = { development: 0, 'native-minimum': 8, 'full-qualification': 20 }

function classify(freeBytes) {
  if (freeBytes >= 100 * GiB) return 'PREFERRED'
  if (freeBytes >= 50 * GiB) return 'NORMAL'
  if (freeBytes >= 20 * GiB) return 'CONSTRAINED'
  if (freeBytes >= 8 * GiB) return 'CRITICAL'
  return 'QUALIFICATION_INADMISSIBLE'
}

export function storageHealth(paths, workload, requestedFloorGiB = 0, deps = { realpathSync, statSync, statfsSync }) {
  if (!Object.hasOwn(floors, workload)) throw new TypeError(`Unknown storage workload: ${workload}`)
  if (!Number.isSafeInteger(requestedFloorGiB) || requestedFloorGiB < 0 || requestedFloorGiB > 10000) {
    throw new TypeError('Requested floor must be an integer from 0 through 10000 GiB')
  }
  if (!paths.length) throw new TypeError('At least one filesystem path is required')
  const requiredFreeBytes = Math.max(floors[workload], requestedFloorGiB) * GiB
  const groups = new Map()
  for (const path of paths) {
    const canonical = deps.realpathSync(path)
    const { dev } = deps.statSync(canonical)
    if (groups.has(dev)) {
      const existing = groups.get(dev)
      if (!existing.paths.includes(canonical)) existing.paths.push(canonical)
      continue
    }
    const { bavail, bsize } = deps.statfsSync(canonical)
    const freeBytes = bavail * bsize
    if (!Number.isSafeInteger(freeBytes) || freeBytes < 0) throw new Error('Filesystem capacity unavailable')
    groups.set(dev, { paths: [canonical], freeBytes, status: classify(freeBytes), admitsWorkload: freeBytes >= requiredFreeBytes })
  }
  const volumes = [...groups.values()]
  return { workload, requiredFreeBytes, volumes, admitsWorkload: volumes.every(volume => volume.admitsWorkload), cleanupExecuted: false }
}

function main() {
  const { values, positionals } = parseArgs({
    options: { workload: { type: 'string', default: 'development' }, 'floor-gib': { type: 'string', default: '0' } },
    allowPositionals: true,
  })
  if (!/^(?:0|[1-9][0-9]*)$/.test(values['floor-gib'])) throw new TypeError('--floor-gib must be a nonnegative integer')
  const result = storageHealth(positionals.length ? positionals : [process.cwd()], values.workload, Number(values['floor-gib']))
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  return result.admitsWorkload ? 0 : 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main() }
  catch (error) {
    console.error(`Storage preflight failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 2
  }
}
