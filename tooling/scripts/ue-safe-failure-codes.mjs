/** Names why a privately logged proof failed. Only upper-case codes that already appear verbatim in this repository's committed code are
 * printed; every other byte of the log, including any baseline value, stays in the private file. */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const CODE = /(?<![A-Za-z0-9_])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+){2,}(?![A-Za-z0-9_])/g

export function safeFailureCodes(log, isCommitted, limit = 12) {
  return [...new Set(log.match(CODE) ?? [])].filter(isCommitted).slice(0, limit)
}
/** Failure codes are quoted literals in code; names that only occur in data, documents or workflow settings are not codes. */
function committedLiteral(code) {
  try {
    return execFileSync('git', ['--no-optional-locks', 'grep', '-lE', `['"\`]${code}`, '--', 'tooling/scripts', 'apps/union-eyes/scripts', 'apps/union-eyes/db/auth', 'packages/db/src'],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== ''
  } catch { return false }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const codes = safeFailureCodes(readFileSync(process.argv[2], 'utf8'), committedLiteral)
  console.log(codes.length ? 'Recorded codes: ' + codes.join(', ') : 'No committed failure code was recorded')
}
