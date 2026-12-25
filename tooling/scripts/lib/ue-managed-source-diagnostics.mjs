/** Source locations only; private planner errors and SQL never enter artifacts. */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { lstatSync, realpathSync } from 'node:fs'

const stages = new Set(['input-admission', 'source-receipt', 'source-plan', 'source-assets', 'reviewed-baseline',
  'forward-bundle', 'source-recipe', 'source-publication', 'complete'])
const sourceName = file => typeof file === 'string' && file.length <= 512 && !/[\x00-\x1f\x7f]/.test(file)
  && !path.isAbsolute(file) && !file.split('/').includes('..') && /\.[cm]?[jt]sx?$/.test(file)
const position = value => Number.isSafeInteger(value) && value > 0 && value <= 10000000
const refusedDdlKinds = new Set(['CommentStmt', 'CreateExtensionStmt', 'ViewStmt', 'CreateSeqStmt', 'AlterSeqStmt',
  'CreateEnumStmt', 'AlterEnumStmt', 'GrantRoleStmt', 'SecLabelStmt', 'SelectStmt', 'DoStmt', 'DropStmt', 'TransactionStmt'])

export function projectManagedSourceFailure(stage, error, { root, trackedFiles }) {
  const result = { code: 'UE_MANAGED_INSTALLED_SOURCE_AUTHORING_REFUSED_OR_FAILED',
    stage: stages.has(stage) ? stage : 'unknown', sourceFrames: [] }
  try {
    // The grammar kind is a closed enum, never an identifier or SQL fragment.
    const prefix = 'UE_UPGRADE_DDL_KIND_REFUSED:'
    const message = typeof error?.message === 'string' ? error.message : ''
    if (message.startsWith(prefix) && refusedDdlKinds.has(message.slice(prefix.length)))
      result.refusal = { code: 'UNSUPPORTED_DDL_KIND', kind: message.slice(prefix.length) }
    if (!path.isAbsolute(root) || realpathSync(root) !== root) return result
    const tracked = new Set([...trackedFiles].filter(sourceName)), seen = new Set()
    const stack = typeof error?.stack === 'string' ? error.stack.slice(0, 65536) : ''
    for (const line of stack.split('\n').slice(0, 100)) {
      if (result.sourceFrames.length === 3) break
      if (line.length > 4096 || !/^\s+at\s/.test(line)) continue
      const match = /(?:\(|\s)((?:file:\/\/\/|\/)[^\s()]+?):(\d+):(\d+)\)?\s*$/.exec(line)
      if (!match) continue
      let absolute = match[1]
      if (absolute.startsWith('file:')) {
        const url = new URL(absolute)
        if (url.search || url.hash) continue
        absolute = fileURLToPath(url)
      }
      const file = path.relative(root, absolute).replaceAll('\\', '/')
      const lineNumber = Number(match[2]), column = Number(match[3])
      if (!sourceName(file) || !tracked.has(file) || !position(lineNumber) || !position(column)) continue
      const stat = lstatSync(absolute)
      if (!stat.isFile() || stat.isSymbolicLink() || realpathSync(absolute) !== absolute) continue
      const identity = `${file}:${lineNumber}:${column}`
      if (seen.has(identity)) continue
      seen.add(identity); result.sourceFrames.push({ file, line: lineNumber, column })
    }
  } catch { /* An uncertain source path produces no additional diagnostic. */ }
  return result
}
