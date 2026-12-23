import { BRANCH_REPORTING_CUSTODIAN } from '../../db/auth/branch-reporting-roles'
import { SSO_SESSION_CUSTODIAN } from '../../db/auth/sso-session-roles'
import { DOCUMENT_COPY_CUSTODIAN } from '../../db/auth/document-copy-roles'
import { RETENTION_PRIMARY_EXECUTOR } from '../../db/auth/retention-primary-roles'
import { SCHEDULED_INBOUND_OWNER } from '../../db/auth/scheduled-inbound-expiry-routine'
import { EXIT_CATALOGUE_READER, EXIT_CLOSURE_EXECUTOR } from '../../db/auth/institution-exit-roles'
import { AUTH_EXECUTION_ROLES } from './auth-sql'
import { FRAMEWORK_ROLES } from './framework-contract'
import {EXTERNAL_PACKET_OWNER} from '../../lib/representation-workflows/external-packet-owner'
import { EXTERNAL_READ_OWNER } from '../../lib/external-resource-read/source'

export const INSTALLER_FUNCTION_OWNER_ROLES = [
  AUTH_EXECUTION_ROLES.riskReader,
  AUTH_EXECUTION_ROLES.providerReader,
  AUTH_EXECUTION_ROLES.orgAuthorityReader,
  FRAMEWORK_ROLES.reader,
  EXIT_CATALOGUE_READER,
  EXIT_CLOSURE_EXECUTOR,
  RETENTION_PRIMARY_EXECUTOR,
  DOCUMENT_COPY_CUSTODIAN,
  BRANCH_REPORTING_CUSTODIAN,
  SSO_SESSION_CUSTODIAN,
  SCHEDULED_INBOUND_OWNER,
] as const

export const CANONICAL_BOOTSTRAP_ROLES = [
  'ue_v2_owner',
  'union_eyes_runtime',
  'union_eyes_system',
  ...Object.values(AUTH_EXECUTION_ROLES),
  ...Object.values(FRAMEWORK_ROLES),
  EXTERNAL_READ_OWNER,
  EXTERNAL_PACKET_OWNER,
  EXIT_CATALOGUE_READER,
  EXIT_CLOSURE_EXECUTOR,
  RETENTION_PRIMARY_EXECUTOR,
  DOCUMENT_COPY_CUSTODIAN,
  BRANCH_REPORTING_CUSTODIAN,
  SSO_SESSION_CUSTODIAN,
  SCHEDULED_INBOUND_OWNER,
]
export const canonicalRoleSqlList = CANONICAL_BOOTSTRAP_ROLES.map(
  (role) => `'${role.replaceAll("'", "''")}'`,
).join(',')
