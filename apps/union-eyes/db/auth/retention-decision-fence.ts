import type { PhysicalGuardContract } from './physical-guard-catalog'

export const RETENTION_DECISION_LOCK_PREFIX = 'ue:retention:'

/** A lock acquired after waiting cannot refresh a repeatable-read snapshot.
 * Destructive provider decisions must reject that isolation before external I/O. */
export const RETENTION_READ_COMMITTED_REQUIRED_SQL = `IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
 RAISE EXCEPTION 'UE_RETENTION_REQUIRES_READ_COMMITTED' USING ERRCODE='25001';
END IF;`

const name = 'aa_ue_retention_decision_fence'
const relations = [
  ['ue_legal_holds', 'INSERT OR UPDATE', 23],
  ['ue_governance_instrument_versions', 'UPDATE', 19],
  ['ue_integration_inbound_deliveries', 'UPDATE', 19],
  ['ue_ingestion_reconciliation_items', 'UPDATE', 19],
] as const

// PostgreSQL fires BEFORE triggers by name; take the lock before the eligibility guards read policy or holds.
export const RETENTION_DECISION_FENCE: PhysicalGuardContract = {
  source: 'apps/union-eyes/db/auth/retention-decision-fence.ts',
  references: [],
  tables: relations.map(([table]) => table),
  functions: [{
    name, args: '', returns: 'trigger', language: 'plpgsql', volatility: 'v', path: 'pg_catalog', callable: false,
    body: `
DECLARE disposal boolean := false;
BEGIN
  IF TG_TABLE_SCHEMA <> 'public' THEN
    RAISE EXCEPTION 'UE_RETENTION_FENCE_TARGET_INVALID' USING ERRCODE='42501';
  END IF;
  CASE TG_TABLE_NAME
    WHEN 'ue_legal_holds' THEN
      IF TG_OP = 'UPDATE' THEN
        IF OLD.released_at IS NOT DISTINCT FROM NEW.released_at THEN RETURN NEW; END IF;
      END IF;
    WHEN 'ue_governance_instrument_versions' THEN
      IF OLD.instrument_kind IS DISTINCT FROM 'policy' OR OLD.instrument_key NOT IN ('retention','retention-execution-plan')
        OR OLD.approved_at IS NOT NULL OR NEW.approved_at IS NULL THEN RETURN NEW; END IF;
    WHEN 'ue_integration_inbound_deliveries' THEN
      IF OLD.payload_expired_at IS NOT NULL OR NEW.payload_expired_at IS NULL THEN RETURN NEW; END IF;
      disposal := true;
    WHEN 'ue_ingestion_reconciliation_items' THEN
      IF OLD.source_expired_at IS NOT NULL OR NEW.source_expired_at IS NULL THEN RETURN NEW; END IF;
      disposal := true;
    ELSE
      RAISE EXCEPTION 'UE_RETENTION_FENCE_TARGET_INVALID' USING ERRCODE='42501';
  END CASE;
  -- A waiting transaction at a fixed snapshot cannot see a hold that committed before it acquired the fence.
  IF disposal AND current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'UE_RETENTION_REQUIRES_READ_COMMITTED' USING ERRCODE='25001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('${RETENTION_DECISION_LOCK_PREFIX}' || NEW.organization_id::text, 0));
  RETURN NEW;
END;
`,
  }],
  constraints: [],
  triggers: relations.map(([table, events, tgtype]) => ({
    table_name: table, name, function_name: name, tgtype, tgdeferrable: false, tginitdeferred: false, args_hex: '',
    definition: `CREATE TRIGGER ${name} BEFORE ${events} ON public.${table}
  FOR EACH ROW EXECUTE FUNCTION public.${name}()`,
  })),
}
