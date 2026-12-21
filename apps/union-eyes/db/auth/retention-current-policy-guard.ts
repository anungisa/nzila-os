/** Additive current-policy admission for supported primary expiry. No released source is replaced. */
import type { PhysicalGuardContract } from './physical-guard-catalog'
/** Exact shared validation for every source-supported expiry adapter. */
export const RETENTION_POLICY_VALIDATION_SQL = `
  IF jsonb_typeof(policy) IS DISTINCT FROM 'object' OR policy->>'schema' IS DISTINCT FROM 'ue.retention.v1'
    OR jsonb_typeof(policy->'basis') IS DISTINCT FROM 'string' OR length(btrim(policy->>'basis')) NOT BETWEEN 3 AND 500
    OR jsonb_typeof(policy->'classes') IS DISTINCT FROM 'object'
    OR (policy-ARRAY['schema','basis','classes','scheduledInboundSourceId'])<>'{}'::jsonb THEN
    RAISE EXCEPTION 'UE_RETENTION_CURRENT_POLICY_INVALID' USING ERRCODE='23514';
  END IF;
  FOR entry IN SELECT key,value FROM jsonb_each(policy->'classes') LOOP
    IF entry.key NOT IN('import_held_source','inbound_payload','member_record','case_file','document','communication','audit_log','financial_record')
      OR jsonb_typeof(entry.value) IS DISTINCT FROM 'object' OR entry.value-'retainDays'<>'{}'::jsonb
      OR jsonb_typeof(entry.value->'retainDays') IS DISTINCT FROM 'number' OR entry.value->>'retainDays' !~ '^[0-9]{1,5}$' THEN
      RAISE EXCEPTION 'UE_RETENTION_CURRENT_POLICY_INVALID' USING ERRCODE='23514';
    END IF;
    IF (entry.value->>'retainDays')::integer NOT BETWEEN (CASE WHEN entry.key IN('import_held_source','inbound_payload') THEN 180 ELSE 1 END) AND 36500 THEN
      RAISE EXCEPTION 'UE_RETENTION_CURRENT_POLICY_INVALID' USING ERRCODE='23514';
    END IF;
  END LOOP;
  IF policy ? 'scheduledInboundSourceId' AND (jsonb_typeof(policy->'scheduledInboundSourceId') IS DISTINCT FROM 'string'
    OR policy->>'scheduledInboundSourceId' !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR NOT(policy->'classes' ? 'inbound_payload')) THEN
    RAISE EXCEPTION 'UE_RETENTION_CURRENT_POLICY_INVALID' USING ERRCODE='23514';
  END IF;
`
export const RETENTION_CURRENT_POLICY_GUARD: PhysicalGuardContract = {
  source: 'apps/union-eyes/db/auth/retention-current-policy-guard.ts', references: [],
  tables: ['ue_integration_inbound_deliveries', 'ue_ingestion_reconciliation_items'],
  functions: [{ name: 'ab_ue_retention_current_policy_guard', args: '', returns: 'trigger', language: 'plpgsql', volatility: 'v', path: 'pg_catalog', callable: false,
    body: `
DECLARE policy jsonb; entry record;
BEGIN
  IF TG_TABLE_NAME='ue_integration_inbound_deliveries' THEN
    IF OLD.payload_expired_at IS NOT NULL OR NEW.payload_expired_at IS NULL THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME='ue_ingestion_reconciliation_items' THEN
    IF OLD.source_expired_at IS NOT NULL OR NEW.source_expired_at IS NULL THEN RETURN NEW; END IF;
  ELSE RAISE EXCEPTION 'UE_RETENTION_CURRENT_POLICY_TARGET_INVALID'; END IF;
  SELECT content INTO policy FROM public.ue_governance_instrument_versions
    WHERE organization_id=NEW.organization_id AND instrument_kind='policy' AND instrument_key='retention' AND approved_at IS NOT NULL
    ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
${RETENTION_POLICY_VALIDATION_SQL}
  RETURN NEW;
END;
` }], constraints: [],
  triggers: ['ue_integration_inbound_deliveries','ue_ingestion_reconciliation_items'].map(table => ({
    table_name: table, name: 'ab_ue_retention_current_policy_guard', function_name: 'ab_ue_retention_current_policy_guard',
    tgtype: 19, tgdeferrable: false, tginitdeferred: false, args_hex: '',
    definition: `CREATE TRIGGER ab_ue_retention_current_policy_guard BEFORE UPDATE ON public.${table} FOR EACH ROW EXECUTE FUNCTION public.ab_ue_retention_current_policy_guard();`,
  })),
}
