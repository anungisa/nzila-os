import { describe, expect, it } from 'vitest'
import { assertSecurityCompanionRegistration } from '../../../../tooling/scripts/lib/union-eyes-security-companion-contract'
import type { SecurityCompanion } from '../../db/auth/security-companions'

const declared = `CREATE FUNCTION public.ue_registration_probe(row_org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$ SELECT row_org IS NOT NULL $fn$;
REVOKE ALL ON FUNCTION public.ue_registration_probe(uuid) FROM PUBLIC;`
const prerequisiteGrant = 'GRANT EXECUTE ON FUNCTION user_management.auth_business_org_authorized(uuid,text[]) TO nzila_branch_reporting_custodian;'
function companion(id: string, sql: string, kind: SecurityCompanion['kind'] = 'FUNCTIONS'): SecurityCompanion {
  return { id, source: 'apps/union-eyes/db/auth/branch-reporting-authority.ts', kind, compile: () => sql, catalogQuery: 'SELECT 1', inspect: () => [] }
}
async function project(registry: SecurityCompanion[]) {
  return assertSecurityCompanionRegistration([], registry.map(entry => entry.compile()), registry)
}
describe('ordered companion source registration', () => {
  it('validates prerequisite grants while attributing only each producer own declared functions', async () => {
    const result = await project([companion('own', declared + prerequisiteGrant), companion('policy', prerequisiteGrant, 'POLICY_ONLY')])
    expect(result[0].functions.map(fn => fn.signature)).toEqual(['public.ue_registration_probe(uuid)'])
    expect(result[1].functions).toEqual([])
    expect(result[0].functions[0].executeAcl).toEqual([{ role: 'ue_v2_owner', grantable: false }])
  })
  it('rejects unknown and same-name overloaded prerequisite grants', async () => {
    for (const signature of ['public.ue_unknown_registration_probe(uuid)', 'user_management.auth_business_org_authorized(uuid)'])
      await expect(project([companion('unknown', declared + `GRANT EXECUTE ON FUNCTION ${signature} TO union_eyes_runtime;`)])).rejects.toThrow('Function grant has no current producer')
  })
  it('rejects grants before their source producer and duplicate declarations across companions', async () => {
    await expect(project([companion('early', 'GRANT EXECUTE ON FUNCTION public.ue_registration_probe(uuid) TO union_eyes_runtime;', 'POLICY_ONLY'), companion('late', declared)])).rejects.toThrow('Function grant has no current producer')
    await expect(project([companion('one', declared), companion('two', declared)])).rejects.toThrow('Duplicate current function producer')
  })
  it('rejects a policy-only classification that actually creates a function', async () => {
    await expect(project([companion('concealed', declared, 'POLICY_ONLY')])).rejects.toThrow('UE_SECURITY_COMPANION_FUNCTION_VERIFIER_REQUIRED')
  })
})
