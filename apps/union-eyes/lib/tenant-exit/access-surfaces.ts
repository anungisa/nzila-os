/** Fixed source-owned access census and revocation statements. Identifiers and
 * predicates never come from a request or adopted prose. Retained content is
 * not touched and no global account/profile is changed.
 */
export const EXIT_BUSINESS_ACCESS_SURFACES=[
 {surface:'inbound_sources',table:'ue_integration_sources',columns:['status'],live:"status='active'",revoke:"status='revoked',revoked_at=clock_timestamp(),revoked_by=$2,revocation_reason='Governed institutional exit'"},
 {surface:'inbound_credentials',table:'ue_integration_source_credentials',columns:['status'],live:"status='active'",revoke:"status='revoked',revoked_at=clock_timestamp(),revoked_by=$2"},
 {surface:'integration_api_keys',table:'integration_api_keys',columns:['revoked_at','is_active'],live:'revoked_at IS NULL AND is_active IS NOT FALSE',revoke:'is_active=false,revoked_at=clock_timestamp(),revoked_by=$2'},
 {surface:'credential_bindings',table:'integration_credential_bindings',columns:['revoked_at'],live:'revoked_at IS NULL',revoke:"status='revoked',revoked_at=clock_timestamp(),revoked_by=$2"},
 {surface:'scim_configurations',table:'scim_configurations',columns:['revoked_at'],live:'revoked_at IS NULL',revoke:'enabled=false,revoked_at=clock_timestamp()'},
 {surface:'support_grants',table:'ue_support_access_grants',columns:['status','revoked_at','expires_at'],live:"status='approved' AND revoked_at IS NULL AND expires_at>clock_timestamp()",revoke:"status='revoked',revoked_at=clock_timestamp(),revoked_by=$2"},
 {surface:'integration_webhooks',table:'webhook_subscriptions',columns:['enabled'],live:'enabled IS NOT FALSE',revoke:'enabled=false'},
 {surface:'api_access_tokens',table:'api_access_tokens',columns:['enabled','revoked_at'],live:'enabled IS NOT FALSE AND revoked_at IS NULL',revoke:'enabled=false,revoked_at=clock_timestamp(),revoked_by=$2'},
 {surface:'document_access_grants',table:'document_access_grants',columns:['status','revoked_at','expires_at'],live:"status='active' AND revoked_at IS NULL AND(expires_at IS NULL OR expires_at>clock_timestamp())",revoke:"status='revoked',revoked_at=clock_timestamp()"},
 {surface:'external_document_access_grants',table:'external_document_access_grants',columns:['status','revoked_at','expires_at'],live:"status='active' AND revoked_at IS NULL AND(expires_at IS NULL OR expires_at>clock_timestamp())",revoke:"status='revoked',revoked_at=clock_timestamp(),revoked_by=$2"},
 {surface:'external_matter_access_grants',table:'external_matter_access_grants',columns:['status','revoked_at','expires_at'],live:"status='active' AND revoked_at IS NULL AND(expires_at IS NULL OR expires_at>clock_timestamp())",revoke:"status='revoked',revoked_at=clock_timestamp(),revoked_by=$2"},
 {surface:'sso_sessions',table:'sso_sessions',columns:['status'],live:"status='active'",revoke:"status='terminated'"},
] as const
/** Shared deny-only delta used by both capture freezes and terminal scope gates.
 * Missing state never counts as denial and unrelated columns cannot change.
 */
const denialRules=[
 {tables:['organization_members'],columns:['status','updated_at'],state:"to_jsonb(NEW)->>'status' IS NOT DISTINCT FROM 'inactive'"},
 {tables:['ue_integration_sources','ue_integration_source_credentials','integration_credential_bindings','ue_support_access_grants','external_document_access_grants','external_matter_access_grants'],columns:['status','revoked_at','revoked_by','revocation_reason','updated_at'],state:"to_jsonb(NEW)->>'status' IS NOT DISTINCT FROM 'revoked' AND to_jsonb(NEW)->>'revoked_at' IS NOT NULL"},
 {tables:['integration_api_keys'],columns:['is_active','revoked_at','revoked_by','updated_at'],state:"to_jsonb(NEW)->>'is_active' IS NOT DISTINCT FROM 'false' AND to_jsonb(NEW)->>'revoked_at' IS NOT NULL"},
 {tables:['scim_configurations'],columns:['enabled','revoked_at','updated_at'],state:"to_jsonb(NEW)->>'enabled' IS NOT DISTINCT FROM 'false' AND to_jsonb(NEW)->>'revoked_at' IS NOT NULL"},
 {tables:['webhook_subscriptions'],columns:['enabled','updated_at'],state:"to_jsonb(NEW)->>'enabled' IS NOT DISTINCT FROM 'false'"},
 {tables:['api_access_tokens'],columns:['enabled','revoked_at','revoked_by','updated_at'],state:"to_jsonb(NEW)->>'enabled' IS NOT DISTINCT FROM 'false' AND to_jsonb(NEW)->>'revoked_at' IS NOT NULL"},
 {tables:['document_access_grants'],columns:['status','revoked_at','updated_at'],state:"to_jsonb(NEW)->>'status' IS NOT DISTINCT FROM 'revoked' AND to_jsonb(NEW)->>'revoked_at' IS NOT NULL"},
 {tables:['sso_sessions'],columns:['status','updated_at'],state:"to_jsonb(NEW)->>'status' IS NOT DISTINCT FROM 'terminated'"},
] as const
export const EXIT_DENIAL_ROW_SQL='CASE '+denialRules.map(rule=>`WHEN TG_TABLE_NAME IN(${rule.tables.map(t=>`'${t}'`).join(',')}) THEN (to_jsonb(NEW)-ARRAY[${rule.columns.map(c=>`'${c}'`).join(',')}] IS NOT DISTINCT FROM to_jsonb(OLD)-ARRAY[${rule.columns.map(c=>`'${c}'`).join(',')}]) AND(${rule.state})`).join(' ')+' ELSE false END'
