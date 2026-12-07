// Candidate-bound, content-addressed cache for derived context metadata. Never a source of truth:
// an entry is reused only for the exact commit, namespace and tool-source digest it was derived under,
// and only if its own integrity digest verifies. It lives outside the repository in a private directory
// and is meant for path-level metadata only, never for projected source contents.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const sha256 = value => createHash('sha256').update(value).digest('hex')
const hex = /^[a-f0-9]{40,64}$/
const name = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function cacheRoot(env = process.env) {
  if (env.NZILA_ICM_CACHE === 'off') return null
  return env.NZILA_ICM_CACHE_DIR || join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'nzila-icm')
}

/** The digest of the tool sources that derive an entry: any change to them invalidates every entry. */
export function toolDigest(files) {
  if (!Array.isArray(files) || !files.length) throw Error('Tool sources required')
  return sha256(files.map(file => file + '\0' + sha256(readFileSync(file))).sort().join('\n'))
}

export function candidateCache({ commit, namespace, tool, root = cacheRoot() }) {
  if (!hex.test(commit ?? '') || !name.test(namespace ?? '') || !hex.test(tool ?? '')) throw Error('Invalid cache identity')
  const stats = { hits: 0, misses: 0, rejected: 0 }
  if (!root) return { stats, get: () => undefined, set: () => undefined, enabled: false }
  const dir = join(root, namespace)
  const file = join(dir, commit + '-' + tool.slice(0, 16) + '.json')
  return {
    enabled: true, stats,
    get() {
      let text
      try { text = readFileSync(file, 'utf8') } catch { stats.misses++; return undefined }
      try {
        const entry = JSON.parse(text)
        const body = JSON.stringify(entry.value)
        if (entry.commit !== commit || entry.namespace !== namespace || entry.tool !== tool || entry.sha256 !== sha256(body)) throw Error('mismatch')
        stats.hits++
        return entry.value
      } catch { stats.rejected++; return undefined }
    },
    set(value) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      chmodSync(root, 0o700)
      const body = JSON.stringify(value)
      const tmp = file + '.' + randomBytes(6).toString('hex') + '.tmp'
      writeFileSync(tmp, JSON.stringify({ commit, namespace, tool, sha256: sha256(body), value }), { mode: 0o600 })
      renameSync(tmp, file)
      return value
    },
  }
}
