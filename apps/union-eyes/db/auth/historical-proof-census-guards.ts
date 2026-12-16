import type { PhysicalGuardContract } from './physical-guard-catalog'

/** Source-owned prospective CR-24 guards; no historical authorization is conferred. */
export const HISTORICAL_PROOF_CENSUS_GUARDS: PhysicalGuardContract = {
  "source": "apps/union-eyes/db/auth/historical-proof-census-guards.ts",
  "references": [
    {
      "path": "apps/union-eyes/db/migrations-platform/0132_historical_proof_census.sql",
      "sha256": "39fd1991131a742f9c4d9c59f4467151852c000fa4dd0ce1cd460ca8e1c1b6b2"
    }
  ],
  "tables": [
    "ue_historical_proof_census_state",
    "ue_historical_proof_observations"
  ],
  "exclusiveTriggers": true,
  "functions": [
    {
      "name": "ue_historical_proof_census_guard",
      "body": "\nBEGIN\n  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN\n    RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_RETAINED' USING ERRCODE = '23514';\n  END IF;\n  IF TG_OP = 'INSERT' THEN\n    IF NEW.cycle = 0 AND NEW.after_claim_id IS NULL AND NEW.after_operation IS NULL AND NEW.lease_id IS NULL\n        AND NEW.lease_expires_at IS NULL AND NEW.completed_pages = 0 AND NEW.last_page_count = 0 AND NEW.unresolved_observations = 0 THEN RETURN NEW; END IF;\n    RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_INITIAL_STATE_INVALID' USING ERRCODE = '23514';\n  END IF;\n  IF (NEW.id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.created_at) THEN\n    RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_IDENTITY_IMMUTABLE' USING ERRCODE = '23514';\n  END IF;\n  IF (OLD.lease_id IS NULL OR OLD.lease_expires_at <= clock_timestamp())\n      AND NEW.lease_id IS NOT NULL AND NEW.lease_id IS DISTINCT FROM OLD.lease_id\n      AND NEW.lease_expires_at > clock_timestamp() AND NEW.lease_expires_at <= clock_timestamp() + interval '10 minutes'\n      AND (NEW.cycle, NEW.after_claim_id, NEW.after_operation, NEW.completed_pages, NEW.last_page_count, NEW.unresolved_observations)\n        IS NOT DISTINCT FROM (OLD.cycle, OLD.after_claim_id, OLD.after_operation, OLD.completed_pages, OLD.last_page_count, OLD.unresolved_observations) THEN\n    RETURN NEW;\n  END IF;\n  IF OLD.lease_id IS NOT NULL AND OLD.lease_expires_at > clock_timestamp() AND NEW.lease_id IS NULL AND NEW.lease_expires_at IS NULL\n      AND NEW.completed_pages = OLD.completed_pages + 1\n      AND NEW.last_page_count = (SELECT count(*) FROM public.ue_historical_proof_observations o WHERE o.lease_id = OLD.lease_id)\n      AND NEW.unresolved_observations = OLD.unresolved_observations + (SELECT count(*) FROM public.ue_historical_proof_observations o\n        WHERE o.lease_id = OLD.lease_id AND o.outcome <> 'verified_existing_settlement')\n      AND ((NEW.cycle = OLD.cycle + 1 AND NEW.after_claim_id IS NULL AND NEW.after_operation IS NULL)\n        OR (NEW.cycle = OLD.cycle AND NEW.after_claim_id IS NOT NULL AND NEW.last_page_count > 0\n          AND (OLD.after_claim_id IS NULL OR (NEW.after_claim_id, NEW.after_operation) > (OLD.after_claim_id, OLD.after_operation))\n          AND (NEW.after_claim_id, NEW.after_operation) = (SELECT o.claim_id, o.operation\n            FROM public.ue_historical_proof_observations o WHERE o.lease_id = OLD.lease_id ORDER BY o.claim_id DESC, o.operation DESC LIMIT 1))) THEN\n    RETURN NEW;\n  END IF;\n  RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_TRANSITION_REFUSED' USING ERRCODE = '23514';\nEND ",
      "returns": "trigger",
      "args": "",
      "volatility": "v",
      "language": "plpgsql",
      "path": "pg_catalog",
      "callable": false
    },
    {
      "name": "ue_historical_proof_observation_guard",
      "body": "\nBEGIN\n  IF TG_OP <> 'INSERT' THEN\n    RAISE EXCEPTION 'UE_HISTORICAL_OBSERVATION_RETAINED' USING ERRCODE = '23514';\n  END IF;\n  IF NOT EXISTS (SELECT 1 FROM public.ue_historical_proof_census_state s\n      WHERE s.id = 'historical-v1' AND s.lease_id = NEW.lease_id AND s.cycle = NEW.cycle AND s.lease_expires_at > clock_timestamp()\n        AND (s.after_claim_id IS NULL OR (NEW.claim_id, NEW.operation) > (s.after_claim_id, s.after_operation)))\n      OR (SELECT count(*) FROM public.ue_historical_proof_observations o WHERE o.lease_id = NEW.lease_id) >= 200 THEN\n    RAISE EXCEPTION 'UE_HISTORICAL_OBSERVATION_LEASE_INVALID' USING ERRCODE = '23514';\n  END IF;\n  RETURN NEW;\nEND ",
      "returns": "trigger",
      "args": "",
      "volatility": "v",
      "language": "plpgsql",
      "path": "pg_catalog",
      "callable": false
    }
  ],
  "constraints": [],
  "triggers": [
    {
      "table_name": "ue_historical_proof_census_state",
      "name": "ue_historical_proof_census_guard",
      "function_name": "ue_historical_proof_census_guard",
      "tgtype": 31,
      "tgdeferrable": false,
      "tginitdeferred": false,
      "args_hex": "",
      "definition": "CREATE TRIGGER ue_historical_proof_census_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_historical_proof_census_state\n  FOR EACH ROW EXECUTE FUNCTION public.ue_historical_proof_census_guard()"
    },
    {
      "table_name": "ue_historical_proof_census_state",
      "name": "ue_historical_proof_census_no_truncate",
      "function_name": "ue_historical_proof_census_guard",
      "tgtype": 34,
      "tgdeferrable": false,
      "tginitdeferred": false,
      "args_hex": "",
      "definition": "CREATE TRIGGER ue_historical_proof_census_no_truncate BEFORE TRUNCATE ON public.ue_historical_proof_census_state\n  FOR EACH STATEMENT EXECUTE FUNCTION public.ue_historical_proof_census_guard()"
    },
    {
      "table_name": "ue_historical_proof_observations",
      "name": "ue_historical_proof_observation_guard",
      "function_name": "ue_historical_proof_observation_guard",
      "tgtype": 31,
      "tgdeferrable": false,
      "tginitdeferred": false,
      "args_hex": "",
      "definition": "CREATE TRIGGER ue_historical_proof_observation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_historical_proof_observations\n  FOR EACH ROW EXECUTE FUNCTION public.ue_historical_proof_observation_guard()"
    },
    {
      "table_name": "ue_historical_proof_observations",
      "name": "ue_historical_proof_observation_no_truncate",
      "function_name": "ue_historical_proof_observation_guard",
      "tgtype": 34,
      "tgdeferrable": false,
      "tginitdeferred": false,
      "args_hex": "",
      "definition": "CREATE TRIGGER ue_historical_proof_observation_no_truncate BEFORE TRUNCATE ON public.ue_historical_proof_observations\n  FOR EACH STATEMENT EXECUTE FUNCTION public.ue_historical_proof_observation_guard()"
    }
  ]
}
