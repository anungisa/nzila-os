/** The shared auth source is packages/db/src/schema/auth.ts. These are the
 * only organization-owned, nonsecret metadata adapters. No global identity,
 * bearer/session, reset, invite, provider or MFA relation is portable here.
 * Arbitrary JSON is withheld even when a classification asks for a leaf.
 */
export const EXIT_AUTH_METADATA_SOURCES=[
 {relation:'user_management.organization_users',table:'organization_users',keyColumn:'organization_user_id',
  columns:['organization_user_id','organization_id','user_id','role','is_active','is_primary','invited_by','invited_at','joined_at','last_access_at','created_at','updated_at'],
  columnTypes:{organization_user_id:'uuid',organization_id:'uuid',user_id:'character varying',role:'character varying',is_active:'boolean',is_primary:'boolean',invited_by:'character varying',invited_at:'timestamp with time zone',joined_at:'timestamp with time zone',last_access_at:'timestamp with time zone',created_at:'timestamp with time zone',updated_at:'timestamp with time zone'},
  withheldColumns:['permissions']},
 {relation:'user_management.org_auth_policies',table:'org_auth_policies',keyColumn:'organization_id',
  columns:['organization_id','allow_local_auth','allow_magic_link','allow_sso','require_sso','require_invite','password_reset_allowed','sso_provider_id','updated_by','updated_at','created_at'],
  columnTypes:{organization_id:'uuid',allow_local_auth:'boolean',allow_magic_link:'boolean',allow_sso:'boolean',require_sso:'boolean',require_invite:'boolean',password_reset_allowed:'boolean',sso_provider_id:'uuid',updated_by:'character varying',updated_at:'timestamp with time zone',created_at:'timestamp with time zone'},
  withheldColumns:['allowed_email_domains','mfa_required_for_roles']},
] as const

export function exitAuthMetadataSource(relation:string){return EXIT_AUTH_METADATA_SOURCES.find(source=>source.relation===relation)}
export function exitAuthMetadataColumnAllowed(relation:string,column:string,handling:string){
 const source=exitAuthMetadataSource(relation)
 return !!source&&(handling==='withhold'||handling==='scalar'&&(source.columns as readonly string[]).includes(column))
}
