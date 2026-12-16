/** Static source-bound route classification only. These assertions are not HTTP,
 * database, provider or integrated authority qualification. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { delegatedRouteBoundaries } from '../../scripts/lib/route-coverage-scan'

const root = resolve(__dirname, '../..')
const source = (path: string) => readFileSync(resolve(root, path), 'utf8')
function body(path: string, name: string) {
  const text = source(path), file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const node = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  expect(node, `${path}:${name}`).toBeDefined()
  return node!.getText(file).replace(/\s+/g, ' ')
}
const boundaries = [
  ['@/lib/authority/store/institutional-intervention', 'issueTargetInterventionMandate'],
  ['@/lib/audit/decision-proof-recovery', 'admitProofRecovery'],
  ['@/lib/tenant-exit/service', 'downloadTenantExitArtifactPartIn'],
] as const

it('recognizes a bound invocation only from its exact reviewed module and HTTP export', () => {
  for (const [module, name] of boundaries) {
    const text = `import { ${name} as run } from '${module}'; export const POST = () => run();`
    expect(delegatedRouteBoundaries(text, 'POST')).toEqual([expect.objectContaining({ module, kernel: true, audit: 'ATOMIC_SERVICE' })])
    expect(delegatedRouteBoundaries(text, 'GET')).toEqual([])
  }
})

it('does not grant classification from an unused import, comment or unrelated local function', () => {
  for (const [module, name] of boundaries) {
    expect(delegatedRouteBoundaries(`import { ${name} } from '${module}';
      const unused = () => ${name}(); /* ${name}() */ export const POST = () => null;`, 'POST')).toEqual([])
  }
})

it('refuses same-name functions from another module and shadowed imported bindings', () => {
  for (const [module, name] of boundaries) {
    expect(delegatedRouteBoundaries(`import { ${name} } from '@/unreviewed'; export const POST = () => ${name}();`, 'POST')).toEqual([])
    expect(delegatedRouteBoundaries(`import { ${name} } from '${module}'; export const POST = (${name}: () => void) => ${name}();`, 'POST')).toEqual([])
  }
})

it('does not lend a reviewed read or guarded sibling export to an unrelated mutation', () => {
  const text = `import { readProofRecoveryDetails } from '@/lib/audit/decision-proof-recovery';
    export const GET = () => readProofRecoveryDetails(); export const POST = () => unreviewedWrite();`
  expect(delegatedRouteBoundaries(text, 'GET')).toEqual([expect.objectContaining({ kernel: true })])
  expect(delegatedRouteBoundaries(text, 'POST')).toEqual([])
})

it('pins institutional classification to the existing target kernel issuance and audit lifecycle', () => {
  const path = 'lib/authority/store/institutional-intervention.ts'
  for (const [name, call] of [
    ['requestTargetInterventionMandate', 'await requestIssuanceApproval(exec, deps,'],
    ['issueTargetInterventionMandate', 'return issueMandate(exec, deps,'],
    ['revokeTargetInterventionMandate', 'return changeMandate(exec, deps,'],
  ]) expect(body(path, name)).toContain(call)
  const route = source('app/api/governance/institutional-interventions/route.ts')
  expect(route).toContain('return runAuthority(actor, async (exec, tx) =>')
  expect(route).toContain('await verifyInterventionEvidenceIn(tx,')
  expect(body('lib/governance/authority-route-support.ts', 'runAuthority')).toContain('withRLSContext(')
})

it('pins proof recovery classification to explicit kernel actions and mandatory audit on the same executor', () => {
  const path = 'lib/audit/decision-proof-recovery.ts'
  const admission = body(path, 'admission')
  expect(admission).toContain('assertAllowed(await enforceAuthority(exec, deps,')
  expect(admission).toContain("type: 'proof_obligation'")
  for (const name of ['proposeProofRecovery', 'admitProofRecovery']) {
    expect(body(path, name)).toContain("await admission(exec, deps, actor, decisionId, 'proof:recover')")
    expect(body(path, name)).toContain('await auditIn(exec, actor,')
  }
  expect(body(path, 'auditIn')).toContain('await appendCanonicalAuditLog(asRlsTx(exec),')
  const transaction = body('lib/operations/proof-recovery-api.ts', 'proofRecoveryTransaction')
  expect(transaction).toContain('enabled = proofRecoveryEnabled()')
  expect(transaction).toContain('withRLSContext({ organizationId }, tx => work(drizzleExecutor(tx),')
})

it('pins each bounded part and resume to current case/class authority and atomic checkpoint audit', () => {
  const path = 'lib/tenant-exit/service.ts'
  for (const name of ['downloadTenantExitArtifactPartIn', 'resumeTenantExitArtifactIn'])
    expect(body(path, name)).toContain('await authorizedArtifact(tx, actor, id)')
  expect(body(path, 'authorizedArtifact')).toContain('await ensureExport(tx, actor, caseId)')
  expect(body(path, 'authorizedArtifact')).toContain('await exitDocumentReleaseCurrentIn(tx, actor, bytes)')
  expect(body(path, 'ensureExport')).toContain("action: 'case:export_sealed_evidence'")
  expect(body(path, 'downloadTenantExitArtifactPartIn')).toContain("await audit(tx, actor, 'tenant_exit.artifact.part_downloaded'")
  expect(body(path, 'audit')).toContain('await persistAtomicAudit(tx,')
})
