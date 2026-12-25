import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { projectCurrentCompilerSecurity } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import { compileCaseDomainSupportSql } from './case-primary-domain-guards'
import { DOCUMENT_COPY_CUSTODIAN } from './document-copy-roles'
import { EXIT_CLOSURE_EXECUTOR } from './institution-exit-roles'
import { originalHelperProfiles, retentionPrimaryHelperProfiles } from './retention-primary-helper-profiles'
import { RETENTION_PRIMARY_EXECUTOR } from './retention-primary-roles'
import { SUPPORT_GRANT_OLD_FUNCTIONS, supportGrantProfileCheck } from './support-grant-authority'

const signature = 'public.ue_case_domain_row_current(xid)'
const reference = SUPPORT_GRANT_OLD_FUNCTIONS.find(fn => fn.signature === signature)!
const expected = () => retentionPrimaryHelperProfiles([reference])[0]
const normalized = (profile: typeof reference) => ({ ...profile,
  executeAcl: [...profile.executeAcl].sort((a, b) => a.role.localeCompare(b.role)),
})

it('matches the complete case-domain compiler profile while preserving the frozen support preimage', async () => {
  const original = structuredClone(reference)
  const projection = await projectCurrentCompilerSecurity([compileCaseDomainSupportSql()])
  const actual = projection.functions.filter(fn => fn.signature === signature)
  expect(actual).toHaveLength(1)
  expect(normalized(actual[0])).toEqual(normalized(expected()))
  expect(expected().executeAcl).toEqual([
    ...reference.executeAcl,
    ...[RETENTION_PRIMARY_EXECUTOR, DOCUMENT_COPY_CUSTODIAN, EXIT_CLOSURE_EXECUTOR].map(role => ({ role, grantable: false })),
  ].sort((a, b) => a.role.localeCompare(b.role)))
  expect(reference).toEqual(original)
  expect(reference.executeAcl).toHaveLength(3)
  expect(() => retentionPrimaryHelperProfiles([expected()])).toThrow('RETENTION_PRIMARY_CALLER_ALREADY_IN_REFERENCE_PROFILE')
})

it('admits the actual compiled helper and rejects missing, unknown, grantable or changed authority without repairing it', async () => {
  const source = compileCaseDomainSupportSql()
  const marker = 'CREATE FUNCTION public.ue_case_domain_row_current(row_xmin xid)'
  expect(source.split(marker)).toHaveLength(2)
  const start = source.indexOf(marker)
  const finish = source.indexOf('CREATE FUNCTION public.', start + marker.length)
  expect(finish).toBeGreaterThan(start)
  const db = new PGlite()
  try {
    const roles = ['nzila_auth_org_authority_reader', 'ue_v2_owner', 'union_eyes_runtime', 'union_eyes_system',
      RETENTION_PRIMARY_EXECUTOR, DOCUMENT_COPY_CUSTODIAN, EXIT_CLOSURE_EXECUTOR, 'ue_support_unreviewed']
    await db.exec(roles.map(role => `CREATE ROLE ${role} NOLOGIN NOINHERIT;`).join('\n'))
    // Execute the unchanged production compiler's complete function/owner/ACL block.
    await db.exec(source.slice(start, finish))
    const check = supportGrantProfileCheck([expected()], 'closed_row_current_test')
    await db.exec(check)
    for (const mutation of [
      `REVOKE EXECUTE ON FUNCTION ${signature} FROM ${EXIT_CLOSURE_EXECUTOR}`,
      `GRANT EXECUTE ON FUNCTION ${signature} TO ue_support_unreviewed`,
      `GRANT EXECUTE ON FUNCTION ${signature} TO ${EXIT_CLOSURE_EXECUTOR} WITH GRANT OPTION`,
      `ALTER FUNCTION ${signature} STABLE`,
      `CREATE OR REPLACE FUNCTION public.ue_case_domain_row_current(row_xmin xid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN RETURN false;END$$`,
      `ALTER FUNCTION ${signature} COST 1`,
    ]) {
      await db.exec('BEGIN')
      try {
        await db.exec(mutation)
        await expect(db.exec(check)).rejects.toThrow(/Support exact (function body\/metadata\/ACL|source execution header) differs/)
      } finally {
        await db.exec('ROLLBACK')
      }
      await db.exec(check)
    }
  } finally {
    await db.close()
  }
}, 60000)

it('recovers exactly the original callers for frozen forward migrations and leaves any undeclared caller visible', () => {
  const current = retentionPrimaryHelperProfiles(SUPPORT_GRANT_OLD_FUNCTIONS)
  expect(originalHelperProfiles(current).map(normalized)).toEqual(SUPPORT_GRANT_OLD_FUNCTIONS.map(normalized))
  const widened = { ...expected(), executeAcl: [...expected().executeAcl, { role: 'undeclared_caller', grantable: false }] }
  expect(originalHelperProfiles([widened])[0].executeAcl.map(entry => entry.role)).toContain('undeclared_caller')
})
