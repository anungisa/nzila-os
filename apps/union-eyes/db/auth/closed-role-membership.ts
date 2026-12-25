/**
 * On a managed server the installing login is not a superuser. PostgreSQL 16 then records, for every role that login creates, one edge it cannot
 * revoke: ADMIN only (no INHERIT, no SET), granted by the bootstrap superuser. The edge gives its holder none of the role's privileges.
 *
 * `edge` aliases the pg_auth_members row being judged. The expression is true for that one edge and for nothing else: an edge that lets its holder
 * use the role, one a non-superuser granted, one held by a superuser or by a login that cannot create roles, and either of two ADMIN edges are all
 * false. It is the rule PRIVATE_ROLE_ISOLATED_SQL (lib/operations/catalog-admission-core.mjs) already applies to the external-reader roles. It is for
 * reading an installed catalog; the installers' own preconditions admit no edge but the owner's.
 */
export const creatorAdminEdgeSql = (edge: string): string => `(${edge}.admin_option
 AND coalesce((to_jsonb(${edge})->>'inherit_option')::boolean,true) IS FALSE
 AND coalesce((to_jsonb(${edge})->>'set_option')::boolean,true) IS FALSE
 AND EXISTS(SELECT FROM pg_roles creator_grantor WHERE creator_grantor.oid=${edge}.grantor AND creator_grantor.rolsuper)
 AND EXISTS(SELECT FROM pg_roles creator_login WHERE creator_login.oid=${edge}.member AND creator_login.rolcreaterole AND NOT creator_login.rolsuper)
 AND (SELECT count(*) FROM pg_auth_members creator_edge WHERE creator_edge.roleid=${edge}.roleid AND creator_edge.admin_option)=1)`
