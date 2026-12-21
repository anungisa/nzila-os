import { BRANCH_REPORTING_CUSTODIAN } from '../../db/auth/branch-reporting-roles'
import { DOCUMENT_COPY_CUSTODIAN } from '../../db/auth/document-copy-roles'
import { EXIT_CLOSURE_EXECUTOR, EXIT_CATALOGUE_READER } from '../../db/auth/institution-exit-roles'
import { RETENTION_PRIMARY_EXECUTOR } from '../../db/auth/retention-primary-roles'
import { compileAuthBootstrapSql as compileCanonicalAuthBootstrapSql, compileAuthOrgBindingSql as compileCanonicalAuthOrgBindingSql } from '../../../../packages/db/src/auth-storage-authority'
import {
  AUTH_FUNCTION_EXPECTATIONS as canonicalFunctionExpectations,
  buildAuthBusinessFunctionCatalogQuery,
} from '../../../../packages/db/src/auth-storage-authority'
import { EXTERNAL_READ_OWNER } from '../../lib/external-resource-read/source'

// The private reader consumes the organization predicate and the same-org
// qualification membership companion; generic cross-product defaults stay fixed.
export const AUTH_FUNCTION_EXPECTATIONS = canonicalFunctionExpectations.map(expected =>
  ['auth_business_org_authorized', 'ue_authority_membership_rows'].includes(expected.name)
    ? { ...expected, callers: [...expected.callers, EXTERNAL_READ_OWNER, RETENTION_PRIMARY_EXECUTOR, ...(expected.name==='auth_business_org_authorized'?[EXIT_CLOSURE_EXECUTOR,EXIT_CATALOGUE_READER,DOCUMENT_COPY_CUSTODIAN,BRANCH_REPORTING_CUSTODIAN]:[])] }
    : expected)
export const AUTH_BUSINESS_FUNCTION_CATALOG_QUERY = buildAuthBusinessFunctionCatalogQuery({
  auth_business_org_authorized: [EXTERNAL_READ_OWNER, RETENTION_PRIMARY_EXECUTOR, EXIT_CLOSURE_EXECUTOR, EXIT_CATALOGUE_READER, DOCUMENT_COPY_CUSTODIAN, BRANCH_REPORTING_CUSTODIAN],
})

export {
  AUTH_EXECUTION_ROLES,
  AUTH_BOUNDARY_GAPS,
  authContextSettings,
  authExecutionRole,
  AUTH_PRIVILEGE_EXPECTATIONS,
  authColumnPrivilegeAllowed,
  authSystemColumnPrivilegeAllowed,
  authTablePrivilegeAllowed,
  AUTH_PUBLIC_BINDING_EXPECTATIONS,
  AUTH_ROLE_MEMBERSHIP_EXPECTATIONS,
  AUTH_BUSINESS_ORG_PREDICATE,
  AUTH_BUSINESS_USER_PARENT_PREDICATE,
  AUTH_BUSINESS_MEMBER_PARENT_PREDICATE,
  AUTH_BUSINESS_CONTEXT_KEYS,
  authBusinessContextSettings,
  authBusinessFunctionViolations,
  type AuthExecutionContext,
} from '../../../../packages/db/src/auth-storage-authority'

/** UE-only closed retention consumer; cross-product auth defaults stay fixed. */
export function compileAuthBootstrapSql(options: Parameters<typeof compileCanonicalAuthBootstrapSql>[0] = {}): string {
  return compileCanonicalAuthBootstrapSql(options) + `\nGRANT USAGE ON SCHEMA user_management TO ${RETENTION_PRIMARY_EXECUTOR},${EXIT_CLOSURE_EXECUTOR},${EXIT_CATALOGUE_READER},${DOCUMENT_COPY_CUSTODIAN},${BRANCH_REPORTING_CUSTODIAN};\nGRANT EXECUTE ON FUNCTION user_management.auth_business_org_authorized(uuid,text[]) TO ${RETENTION_PRIMARY_EXECUTOR},${EXIT_CLOSURE_EXECUTOR},${EXIT_CATALOGUE_READER},${DOCUMENT_COPY_CUSTODIAN},${BRANCH_REPORTING_CUSTODIAN};`
}

export function compileAuthOrgBindingSql(options: Parameters<typeof compileCanonicalAuthOrgBindingSql>[0] = {}): string {
  return compileCanonicalAuthOrgBindingSql(options) + `\nGRANT USAGE ON SCHEMA user_management TO ${RETENTION_PRIMARY_EXECUTOR},${EXIT_CLOSURE_EXECUTOR},${EXIT_CATALOGUE_READER},${DOCUMENT_COPY_CUSTODIAN},${BRANCH_REPORTING_CUSTODIAN};\nGRANT EXECUTE ON FUNCTION user_management.auth_business_org_authorized(uuid,text[]) TO ${RETENTION_PRIMARY_EXECUTOR},${EXIT_CLOSURE_EXECUTOR},${EXIT_CATALOGUE_READER},${DOCUMENT_COPY_CUSTODIAN},${BRANCH_REPORTING_CUSTODIAN};`
}
