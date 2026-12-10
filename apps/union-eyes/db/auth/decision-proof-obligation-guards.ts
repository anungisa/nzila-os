import { DECISION_PROOF_OBLIGATION_TABLE as table } from '../rls-storage-authority/decision-proof-obligations'
import type { PhysicalGuardContract } from './physical-guard-catalog'

const name = 'ue_decision_proof_obligation_guard'
const body = `
DECLARE expected_type text;
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_RETAINED' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    expected_type := CASE NEW.operation
      WHEN 'intake' THEN 'union.grievance.intake.submitted'
      WHEN 'escalation' THEN 'union.case.escalated' END;
    IF NEW.status <> 'pending' OR NEW.attempts <> 0 OR NOT (NEW.envelope @> jsonb_build_object(
      'system', 'platform-nar', 'version', 'ue.platform-decision-envelope.v1', 'decisionId', NEW.decision_id::text,
      'decisionType', expected_type, 'envelopeDigest', NEW.envelope_sha256,
      'decision', jsonb_build_object('id', NEW.decision_id::text, 'organizationId', NEW.organization_id::text,
        'resourceId', NEW.claim_id::text, 'actor', jsonb_build_object('id', NEW.actor_id, 'type', 'user'),
        'outcome', jsonb_build_object('status', 'approved'))
    )) THEN
      RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_INVALID' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.decision_id, NEW.organization_id, NEW.claim_id, NEW.operation, NEW.actor_id, NEW.envelope, NEW.envelope_sha256, NEW.created_at)
    IS DISTINCT FROM (OLD.decision_id, OLD.organization_id, OLD.claim_id, OLD.operation, OLD.actor_id, OLD.envelope, OLD.envelope_sha256, OLD.created_at) THEN
    RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF (OLD.status IN ('pending', 'processing')) AND NEW.status = 'processing' AND NEW.attempts = OLD.attempts + 1
      AND (CASE WHEN OLD.status = 'pending' THEN OLD.next_attempt_at ELSE OLD.lease_expires_at END) <= statement_timestamp()
      AND NEW.lease_id IS DISTINCT FROM OLD.lease_id
      AND NEW.lease_expires_at > statement_timestamp() AND NEW.lease_expires_at <= statement_timestamp() + interval '10 minutes' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'processing' AND NEW.status IN ('pending', 'settled', 'quarantined') AND NEW.attempts = OLD.attempts
      AND (OLD.lease_expires_at > statement_timestamp() OR (OLD.attempts = 12 AND NEW.status = 'quarantined' AND NEW.failure_code = 'LEASE_RETRY_EXHAUSTED'))
      AND (NEW.status <> 'pending' OR (NEW.next_attempt_at > statement_timestamp() AND NEW.next_attempt_at <= statement_timestamp() + interval '1 hour')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_TRANSITION_REFUSED' USING ERRCODE = '23514';
END `

export const DECISION_PROOF_OBLIGATION_GUARDS: PhysicalGuardContract = {
  source: 'apps/union-eyes/db/auth/decision-proof-obligation-guards.ts',
  references: [{
    path: 'apps/union-eyes/db/migrations-platform/0130_decision_proof_obligations.sql',
    sha256: 'c2c1a04f1ff4e57eb03bfc25dbf7bdd549004efc7d85f4fd6d1f9241247c1ce5',
  }],
  tables: [table],
  exclusiveTriggers: true,
  functions: [{ name, body, returns: 'trigger', args: '', volatility: 'v', language: 'plpgsql', path: 'pg_catalog', callable: false }],
  constraints: [],
  triggers: [
    {
      table_name: table, name, function_name: name, tgtype: 31,
      tgdeferrable: false, tginitdeferred: false, args_hex: '',
      definition: `CREATE TRIGGER ${name} BEFORE INSERT OR UPDATE OR DELETE ON public.${table}
  FOR EACH ROW EXECUTE FUNCTION public.${name}()`,
    },
    {
      table_name: table, name: 'ue_decision_proof_obligation_no_truncate', function_name: name, tgtype: 34,
      tgdeferrable: false, tginitdeferred: false, args_hex: '',
      definition: `CREATE TRIGGER ue_decision_proof_obligation_no_truncate BEFORE TRUNCATE ON public.${table}
  FOR EACH STATEMENT EXECUTE FUNCTION public.${name}()`,
    },
  ],
}
