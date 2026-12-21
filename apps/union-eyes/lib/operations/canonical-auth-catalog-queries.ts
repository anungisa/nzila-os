/** Source-owned authentication catalogue reads. This module deliberately has
 * no dependency on packaged target geometry or runtime admission artifacts.
 */
import { AUTH_EXECUTION_ROLES } from '@nzila/db/auth-storage-authority'
import { membershipCatalogProjectionSql, type CanonicalPostgresMajor } from '../../../../packages/db/src/auth-storage-authority/membership-semantics'

const roles = [...Object.values(AUTH_EXECUTION_ROLES), 'union_eyes_runtime', 'union_eyes_system']
const literals = roles.map((role) => `'${role}'`).join(',')

// The same source-owned statements drive serial inspection and the default
// single-statement snapshot. Keep validation below independent of transport.
export function canonicalAuthMembershipQuery(postgresMajor: CanonicalPostgresMajor = 16) {
  const options = membershipCatalogProjectionSql(postgresMajor, { membershipAlias: 'm', memberAlias: 'member' })
  return `SELECT member.rolname AS member,granted.rolname AS granted,${options.adminOption} AS admin_option,
    ${options.inheritOption} AS inherit_option,${options.setOption} AS set_option
    FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles member ON member.oid=m.member JOIN pg_catalog.pg_roles granted ON granted.oid=m.roleid
    WHERE member.rolname IN (${literals})`
}
export const CANONICAL_AUTH_QUERIES = {
  roles: `SELECT rolname,rolsuper,rolbypassrls,rolinherit,rolcanlogin,rolcreatedb,rolcreaterole,
    pg_catalog.has_schema_privilege(rolname,'user_management','USAGE') AS auth_usage,
    pg_catalog.has_schema_privilege(rolname,'user_management','CREATE') AS auth_create,
    pg_catalog.has_schema_privilege(rolname,'public','CREATE') AS public_create
    FROM pg_catalog.pg_roles WHERE rolname IN (${literals})`,
  memberships: canonicalAuthMembershipQuery(),
  columns: `SELECT r.rolname AS role,i.schema_name,i.table_name,v.privilege,
    i.all_columns,
    CASE WHEN pg_catalog.has_table_privilege(r.oid,i.relation_oid,v.privilege) THEN i.all_columns
      ELSE ARRAY(SELECT a.attname::text FROM pg_catalog.pg_attribute a
        WHERE a.attrelid=i.relation_oid AND a.attnum<>0 AND NOT a.attisdropped
          AND pg_catalog.has_column_privilege(r.oid,i.relation_oid,a.attnum,v.privilege)
        ORDER BY a.attname) END AS allowed_columns
    FROM pg_catalog.pg_roles r CROSS JOIN (
      SELECT c.oid AS relation_oid,n.nspname AS schema_name,c.relname AS table_name,
        array_agg(a.attname::text ORDER BY a.attname) AS all_columns
      FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE (n.nspname='user_management' OR
        (n.nspname='public' AND c.relname IN ('platform_identity_bindings','organization_members')))
        AND c.relkind IN ('r','p') AND a.attnum<>0 AND NOT a.attisdropped
      GROUP BY c.oid,n.nspname,c.relname
    ) AS i CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) v(privilege)
    WHERE r.rolname IN (${literals}) AND (i.schema_name='user_management' OR
      (i.schema_name='public' AND r.rolname LIKE 'nzila_auth_%'))`,
  tables: `SELECT r.rolname AS role,n.nspname AS schema_name,c.relname AS table_name,v.privilege,
    pg_catalog.has_table_privilege(r.oid,c.oid,v.privilege) AS allowed,c.relrowsecurity,c.relforcerowsecurity,owner.rolname AS owner
    FROM pg_catalog.pg_roles r CROSS JOIN pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace JOIN pg_catalog.pg_roles owner ON owner.oid=c.relowner
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES','DELETE','TRUNCATE','TRIGGER']) v(privilege)
    WHERE r.rolname IN (${literals}) AND (n.nspname='user_management' OR
      (n.nspname='public' AND c.relname IN ('platform_identity_bindings','organization_members') AND r.rolname LIKE 'nzila_auth_%'))
      AND c.relkind IN ('r','p')`,
  functions: `SELECT p.proname,p.prosecdef,p.proconfig,owner.rolname AS owner,r.rolname AS role,
    pg_catalog.has_function_privilege(r.oid,p.oid,'EXECUTE') AS allowed,pg_catalog.has_function_privilege('public',p.oid,'EXECUTE') AS public_execute
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace JOIN pg_catalog.pg_roles owner ON owner.oid=p.proowner CROSS JOIN pg_catalog.pg_roles r
    WHERE n.nspname='user_management' AND r.rolname IN (${literals})`,
} as const

