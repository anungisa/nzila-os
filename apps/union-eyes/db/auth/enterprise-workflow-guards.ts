import { BRANCH_REPORTING_GUARD } from './branch-reporting-authority'
import { SSO_PROVIDER_CURRENT_GUARD } from './sso-provider-current-authority'
import { EXIT_CLOSURE_POLICY_GUARD } from './tenant-exit-closure-policy-guard'
import { RETENTION_CURRENT_POLICY_GUARD } from './retention-current-policy-guard'
import { PRIVACY_VERIFIED_NOTICE_CLOSURE_GUARD } from './privacy-notice-delivery'
import { PRIVATE_AUTHOR_GUARD } from './private-author-transition'
import { INSTRUMENT_ADOPTION_GUARD } from './instrument-approval-authority'
/** Current source-owned enterprise workflow guards. Registered migration references bind provenance only;
 * installation uses the existing physical-guard compiler and never replays historical SQL. */
import { CASE_DECISION_GUARDS } from './case-decision-guards'
import type { PhysicalGuardContract } from './physical-guard-catalog'
import { TENANT_EXIT_GUARDS, TENANT_EXIT_AUDIT_RETENTION_GUARDS } from './tenant-exit-guards'
import { MEMBER_LIFECYCLE_GUARDS } from './member-lifecycle-guards'
import { GOVERNED_MATTER_GUARDS } from './governed-matter-guards'
import { RETAINED_EVIDENCE_GUARDS } from './retained-evidence-guards'
import { DOCUMENT_ADMISSION_GUARDS } from './document-admission-guards'
import { NOTIFICATION_PROVIDER_LEGACY_GUARDS } from './notification-provider-legacy-guard'
import { SUPPORT_GRANT_PREDECESSOR_INCIDENT_GUARD, SUPPORT_GRANT_FINAL_PREAUTH_GUARDS } from './support-grant-fresh-source'
import { PACKET_LIFECYCLE_GUARDS } from './packet-lifecycle-guards'
import { FORMAL_PERSON_IDENTITY_GUARDS } from './formal-person-identity-guards'
import { CASE_PERSON_REVIEW_GUARDS } from './case-person-review-guards'
import { INSTITUTION_EXIT_GUARDS, INSTITUTION_EXIT_AUDIT_RETENTION } from './institution-exit-guards'
import { HISTORICAL_PROOF_CENSUS_GUARDS } from './historical-proof-census-guards'
import { PROOF_RECOVERY_GUARDS, PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD } from './decision-proof-recovery-guards'
import { PROOF_RECOVERY_TABLES } from './decision-proof-recovery-storage'
import { DECISION_PROOF_OBLIGATION_GUARDS } from './decision-proof-obligation-guards'
import { RETENTION_DECISION_FENCE } from './retention-decision-fence'

export const ENTERPRISE_WORKFLOW_GUARDS: readonly PhysicalGuardContract[] = [
  BRANCH_REPORTING_GUARD,
  SSO_PROVIDER_CURRENT_GUARD,
  INSTRUMENT_ADOPTION_GUARD,
  RETENTION_CURRENT_POLICY_GUARD,
  PRIVACY_VERIFIED_NOTICE_CLOSURE_GUARD,
  PRIVATE_AUTHOR_GUARD,
  EXIT_CLOSURE_POLICY_GUARD,
  RETENTION_DECISION_FENCE,
  SUPPORT_GRANT_PREDECESSOR_INCIDENT_GUARD,
  SUPPORT_GRANT_FINAL_PREAUTH_GUARDS,
  PACKET_LIFECYCLE_GUARDS,
  CASE_DECISION_GUARDS,
  FORMAL_PERSON_IDENTITY_GUARDS,
  CASE_PERSON_REVIEW_GUARDS,
  DECISION_PROOF_OBLIGATION_GUARDS,
  HISTORICAL_PROOF_CENSUS_GUARDS,
  PROOF_RECOVERY_GUARDS,
  ...[INSTITUTION_EXIT_GUARDS, INSTITUTION_EXIT_AUDIT_RETENTION].map(contract => ({ ...contract, references: [{ path: 'apps/union-eyes/db/migrations-platform/0119_institution_exit_metadata_protocol.sql', sha256: '6004988670fd2813150c11b65a4cbf6a1b4c7f1a89af7ac57bcb813b9481f968' }] })),
  ...[TENANT_EXIT_GUARDS, TENANT_EXIT_AUDIT_RETENTION_GUARDS].map(contract => ({...contract,references:[{path:'apps/union-eyes/db/migrations-platform/0116_tenant_exit_selected_case_artifacts.sql',sha256:'e344ad0fc20911e1447709bc9bc8878c9a8aa726443e186154713221cc7c8e84'}]})),
  ...RETAINED_EVIDENCE_GUARDS,
  MEMBER_LIFECYCLE_GUARDS,
  GOVERNED_MATTER_GUARDS,
  ...DOCUMENT_ADMISSION_GUARDS,
  ...NOTIFICATION_PROVIDER_LEGACY_GUARDS,
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0090_inbound_integration_execution.sql",
        "sha256": "cde13b77efc3324dfd8201c67ace34184dd5a7dc56d341f5a97c972c9fbad89d"
      }
    ],
    "tables": [
      "ue_integration_identity_links",
      "ue_integration_inbound_receipts",
      "ue_integration_mapping_versions",
      "ue_integration_outbox",
      "ue_integration_sources"
    ],
    "functions": [
      {
        "name": "ue_integration_source_guard",
        "body": "\nBEGIN\n  -- A statement that changes nothing is not a modification.\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_SOURCE_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.source_key IS DISTINCT FROM OLD.source_key\n     OR NEW.authorized_by IS DISTINCT FROM OLD.authorized_by OR NEW.authorized_at IS DISTINCT FROM OLD.authorized_at\n     OR OLD.status = 'revoked' THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_SOURCE_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_integration_immutable_guard",
        "body": "\nBEGIN\n  -- A statement that changes nothing is not a modification.\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION 'UE_INTEGRATION_RECORD_IMMUTABLE:%', TG_TABLE_NAME USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_integration_receipt_guard",
        "body": "\nBEGIN\n  -- A statement that changes nothing is not a modification.\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_RECEIPT_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF TG_OP = 'UPDATE' THEN\n    IF OLD.status IN ('completed', 'rejected', 'quarantined') THEN\n      RAISE EXCEPTION 'UE_INTEGRATION_RECEIPT_TERMINAL' USING ERRCODE = '42501';\n    END IF;\n    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.source_id IS DISTINCT FROM OLD.source_id\n       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.payload_digest IS DISTINCT FROM OLD.payload_digest\n       OR NEW.mapping_version IS DISTINCT FROM OLD.mapping_version OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at THEN\n      RAISE EXCEPTION 'UE_INTEGRATION_RECEIPT_IDENTITY_IMMUTABLE' USING ERRCODE = '42501';\n    END IF;\n    IF OLD.status = 'failed' AND (NOT OLD.retryable OR NEW.status <> 'claimed') THEN\n      RAISE EXCEPTION 'UE_INTEGRATION_RECEIPT_NOT_RETRYABLE' USING ERRCODE = '42501';\n    END IF;\n    IF NEW.status = 'claimed' AND NEW.claim_token = OLD.claim_token AND OLD.status = 'claimed'\n       AND NEW.attempts <> OLD.attempts THEN\n      RAISE EXCEPTION 'UE_INTEGRATION_RECEIPT_TAKEOVER_NEEDS_NEW_TOKEN' USING ERRCODE = '42501';\n    END IF;\n  END IF;\n  IF NEW.status = 'claimed' AND (TG_OP = 'INSERT' OR OLD.status <> 'claimed' OR NEW.claim_token <> OLD.claim_token) THEN\n    IF NOT EXISTS (\n      SELECT 1 FROM public.ue_integration_sources s\n      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.source_id AND s.status = 'active'\n    ) THEN\n      RAISE EXCEPTION 'UE_INTEGRATION_SOURCE_NOT_ACTIVE' USING ERRCODE = '42501';\n    END IF;\n    IF NOT EXISTS (\n      SELECT 1 FROM public.ue_integration_mapping_versions m\n      WHERE m.organization_id = NEW.organization_id AND m.source_id = NEW.source_id AND m.version = NEW.mapping_version\n    ) THEN\n      RAISE EXCEPTION 'UE_INTEGRATION_MAPPING_VERSION_UNKNOWN' USING ERRCODE = '23503';\n    END IF;\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_integration_identity_link_guard",
        "body": "\nBEGIN\n  -- A statement that changes nothing is not a modification.\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_IDENTITY_LINK_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.source_id IS DISTINCT FROM OLD.source_id\n     OR NEW.entity_type IS DISTINCT FROM OLD.entity_type OR NEW.external_id IS DISTINCT FROM OLD.external_id\n     OR NEW.internal_id IS DISTINCT FROM OLD.internal_id OR NEW.created_by_receipt_id IS DISTINCT FROM OLD.created_by_receipt_id\n     OR OLD.stale_at IS NOT NULL THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_IDENTITY_LINK_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_integration_outbox_guard",
        "body": "\nBEGIN\n  -- A statement that changes nothing is not a modification.\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_OUTBOX_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF OLD.published_at IS NOT NULL OR NEW.published_at IS NULL\n     OR (to_jsonb(NEW) - 'published_at') IS DISTINCT FROM (to_jsonb(OLD) - 'published_at') THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_OUTBOX_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_integration_sources",
        "name": "ue_integration_source_guard",
        "function_name": "ue_integration_source_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_source_guard BEFORE UPDATE OR DELETE ON public.ue_integration_sources\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_source_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_integration_mapping_versions",
        "name": "ue_integration_mapping_versions_immutable",
        "function_name": "ue_integration_immutable_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_mapping_versions_immutable BEFORE UPDATE OR DELETE ON public.ue_integration_mapping_versions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_immutable_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_integration_inbound_receipts",
        "name": "ue_integration_receipt_guard",
        "function_name": "ue_integration_receipt_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_integration_inbound_receipts\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_receipt_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_integration_identity_links",
        "name": "ue_integration_identity_link_guard",
        "function_name": "ue_integration_identity_link_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_identity_link_guard BEFORE UPDATE OR DELETE ON public.ue_integration_identity_links\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_identity_link_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_integration_outbox",
        "name": "ue_integration_outbox_guard",
        "function_name": "ue_integration_outbox_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_outbox_guard BEFORE UPDATE OR DELETE ON public.ue_integration_outbox\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_outbox_guard();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0091_ingestion_provenance_and_manifests.sql",
        "sha256": "b907c1cc703893c4aa35d1356f217fe135493bec335dbce4ae8cadfef6154a8c"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0098_import_person_identity.sql",
        "sha256": "0459f4f7aa688d2fd8abfb8ade4424c13d973c972c33ce739e028e0583f5ea91"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0124_historical_import_reconciliation.sql",
        "sha256": "d0818df44b8ba6b68bd0989e29a67414ba058e62e7adc0089a00839e95f7dbae"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0127_import_representative_authority.sql",
        "sha256": "c5e9a23688561c63022b1650dd5addaa73bcd9333666734ce6c8ed193aed3a5a"
      }
    ],
    "tables": [
      "ue_imported_document_evidence",
      "ue_ingestion_batch_manifests",
      "ue_ingestion_person_crosswalk",
      "ue_ingestion_person_resolutions",
      "ue_ingestion_quarantined_records",
      "ue_ingestion_record_provenance",
      "ue_ingestion_source_manifests"
    ],
    "functions": [
      {
        "name": "ue_ingestion_immutable_guard",
        "body": "\nBEGIN\n  -- A statement that changes nothing is not a modification.\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION 'UE_INGESTION_RECORD_IMMUTABLE:%', TG_TABLE_NAME USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_ingestion_representative_authority_guard",
        "body": "\nBEGIN\n  IF NEW.authority_basis IS DISTINCT FROM 'current_mandate' THEN RETURN NEW; END IF;\n  IF NEW.authority_kind = 'steward_appointment' AND EXISTS (\n    SELECT 1 FROM public.steward_assignments s\n      JOIN public.ue_authority_approval_requests r\n        ON r.organization_id = s.organization_id AND r.subject_type = 'steward_appointment' AND r.subject_id = s.id\n       AND r.status = 'satisfied' AND s.appointed_by = 'approval_request:' || r.id::text\n     WHERE s.id = NEW.authority_ref AND s.organization_id = NEW.organization_id AND s.steward_id = NEW.user_id\n       AND s.status = 'active' AND s.start_date <= current_date AND (s.end_date IS NULL OR s.end_date >= current_date)) THEN\n    RETURN NEW;\n  END IF;\n  IF NEW.authority_kind = 'office_mandate' AND EXISTS (\n    SELECT 1 FROM public.ue_authority_mandates m\n     WHERE m.id = NEW.authority_ref AND m.organization_id = NEW.organization_id AND m.principal_user_id = NEW.user_id\n       AND m.kind = 'executive_office' AND m.status = 'active' AND m.revoked_at IS NULL\n       AND m.effective_at <= clock_timestamp() AND (m.expires_at IS NULL OR m.expires_at > clock_timestamp())\n       AND (NOT m.requires_acceptance OR EXISTS (SELECT 1 FROM public.ue_authority_acceptances a\n         WHERE a.organization_id = m.organization_id AND a.instrument_type = 'mandate' AND a.instrument_id = m.id))) THEN\n    RETURN NEW;\n  END IF;\n  RAISE EXCEPTION 'UE_INGESTION_REPRESENTATIVE_AUTHORITY_REQUIRED' USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_ingestion_batch_manifest_guard",
        "body": "\nBEGIN\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_INGESTION_BATCH_MANIFEST_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF TG_OP = 'INSERT' THEN\n    IF NEW.predecessor_batch_id IS NOT NULL AND NOT EXISTS (\n      SELECT 1 FROM public.ue_ingestion_batch_manifests p\n      WHERE p.batch_id = NEW.predecessor_batch_id AND p.organization_id = NEW.organization_id AND p.source_system = NEW.source_system\n    ) THEN\n      RAISE EXCEPTION 'UE_INGESTION_PREDECESSOR_MISMATCH' USING ERRCODE = '23503';\n    END IF;\n    IF NEW.subject_batch_id IS NOT NULL AND NOT EXISTS (\n      SELECT 1 FROM public.ue_ingestion_batch_manifests s\n      WHERE s.batch_id = NEW.subject_batch_id AND s.organization_id = NEW.organization_id AND s.source_system = NEW.source_system\n        AND (NEW.kind <> 'reversal' OR (s.sealed_at IS NOT NULL AND s.kind <> 'reversal'))\n    ) THEN\n      RAISE EXCEPTION 'UE_INGESTION_SUBJECT_MISMATCH' USING ERRCODE = '23503';\n    END IF;\n    IF NEW.source_manifest_id IS NOT NULL AND NOT EXISTS (\n      SELECT 1 FROM public.ue_ingestion_source_manifests s\n      WHERE s.id = NEW.source_manifest_id AND s.organization_id = NEW.organization_id AND s.source_system = NEW.source_system\n    ) THEN\n      RAISE EXCEPTION 'UE_INGESTION_SOURCE_MANIFEST_MISMATCH' USING ERRCODE = '23503';\n    END IF;\n    IF NEW.sealed_at IS NOT NULL THEN\n      RAISE EXCEPTION 'UE_INGESTION_BATCH_MANIFEST_SEALED_ON_INSERT' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF OLD.sealed_at IS NOT NULL OR NEW.sealed_at IS NULL\n     OR (to_jsonb(NEW) - ARRAY['succeeded','failed','skipped','outcome','sealed_at','outcome_digest'])\n        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['succeeded','failed','skipped','outcome','sealed_at','outcome_digest']) THEN\n    RAISE EXCEPTION 'UE_INGESTION_BATCH_MANIFEST_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_imported_document_evidence_guard",
        "body": "\nBEGIN\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_IMPORTED_DOCUMENT_EVIDENCE_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.document_id IS DISTINCT FROM OLD.document_id\n     OR NEW.batch_id IS DISTINCT FROM OLD.batch_id OR NEW.source_declared_digest IS DISTINCT FROM OLD.source_declared_digest\n     OR (OLD.verification_state <> 'reference_only' AND (NEW.verification_state, NEW.verified_digest, NEW.byte_size, NEW.verified_at)\n         IS DISTINCT FROM (OLD.verification_state, OLD.verified_digest, OLD.byte_size, OLD.verified_at))\n     OR (OLD.scan_state <> 'not_scanned' AND NEW.scan_state IS DISTINCT FROM OLD.scan_state) THEN\n    RAISE EXCEPTION 'UE_IMPORTED_DOCUMENT_EVIDENCE_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_ingestion_source_manifests",
        "name": "ue_ingestion_source_manifests_immutable",
        "function_name": "ue_ingestion_immutable_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_source_manifests_immutable BEFORE UPDATE OR DELETE ON public.ue_ingestion_source_manifests\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_immutable_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_ingestion_record_provenance",
        "name": "ue_ingestion_record_provenance_immutable",
        "function_name": "ue_ingestion_immutable_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_record_provenance_immutable BEFORE UPDATE OR DELETE ON public.ue_ingestion_record_provenance\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_immutable_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_ingestion_batch_manifests",
        "name": "ue_ingestion_batch_manifest_guard",
        "function_name": "ue_ingestion_batch_manifest_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_batch_manifest_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_ingestion_batch_manifests\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_batch_manifest_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_imported_document_evidence",
        "name": "ue_imported_document_evidence_guard",
        "function_name": "ue_imported_document_evidence_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_imported_document_evidence_guard BEFORE UPDATE OR DELETE ON public.ue_imported_document_evidence\n  FOR EACH ROW EXECUTE FUNCTION public.ue_imported_document_evidence_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_ingestion_person_crosswalk",
        "name": "ue_ingestion_person_crosswalk_immutable",
        "function_name": "ue_ingestion_immutable_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_person_crosswalk_immutable BEFORE UPDATE OR DELETE ON public.ue_ingestion_person_crosswalk\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_immutable_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_ingestion_person_resolutions",
        "name": "ue_ingestion_person_resolutions_immutable",
        "function_name": "ue_ingestion_immutable_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_person_resolutions_immutable BEFORE UPDATE OR DELETE ON public.ue_ingestion_person_resolutions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_immutable_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_ingestion_person_resolutions",
        "name": "ue_ingestion_representative_authority_guard",
        "function_name": "ue_ingestion_representative_authority_guard",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_representative_authority_guard BEFORE INSERT ON public.ue_ingestion_person_resolutions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_representative_authority_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_ingestion_quarantined_records",
        "name": "ue_ingestion_quarantined_records_immutable",
        "function_name": "ue_ingestion_immutable_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_quarantined_records_immutable BEFORE UPDATE OR DELETE ON public.ue_ingestion_quarantined_records\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_immutable_guard();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0125_support_emergency_access.sql",
        "sha256": "8d0f878eaaba0cc1cb92ac45707258c330a5fbe6d1dcb19729ff4bd648ab0286"
      }
    ],
    "tables": [
      "ue_support_emergency_access"
    ],
    "functions": [
      {
        "name": "ue_support_emergency_guard",
        "body": "\nDECLARE actor text := NULLIF(current_setting('app.current_user_id', true), ''); g record; at timestamptz := clock_timestamp();\nBEGIN\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  SELECT organization_id, requested_by, grantee_user_id, decided_by, status, duration_minutes, purpose, expires_at, revoked_at INTO g\n    FROM public.ue_support_access_grants WHERE id = NEW.grant_id;\n  IF NOT FOUND OR g.organization_id IS DISTINCT FROM NEW.organization_id THEN\n    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_GRANT_REQUIRED' USING ERRCODE = '23503';\n  END IF;\n  IF TG_OP = 'INSERT' THEN\n    IF actor IS NULL OR NEW.declared_by IS DISTINCT FROM actor OR g.requested_by IS DISTINCT FROM actor OR g.status <> 'requested'\n       OR g.purpose <> 'operational_diagnostics' OR g.duration_minutes > 60 THEN\n      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_PENDING_REQUEST_REQUIRED' USING ERRCODE = '42501';\n    END IF;\n    IF NOT EXISTS (SELECT FROM public.ue_operational_incidents i WHERE i.id = NEW.incident_id AND i.organization_id = NEW.organization_id\n        AND i.kind = 'operational' AND i.severity IN ('high', 'critical') AND i.status IN ('open', 'contained')) THEN\n      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_LIVE_INCIDENT_REQUIRED' USING ERRCODE = '42501';\n    END IF;\n    PERFORM pg_advisory_xact_lock(hashtextextended('ue.support.emergency:' || NEW.organization_id::text, 0));\n    IF EXISTS (SELECT FROM public.ue_support_emergency_access e WHERE e.organization_id = NEW.organization_id\n        AND e.reviewed_at IS NULL AND e.review_due_at <= at) THEN\n      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_REVIEW_OVERDUE' USING ERRCODE = '42501';\n    END IF;\n    IF (SELECT count(*) FROM public.ue_support_emergency_access e WHERE e.organization_id = NEW.organization_id AND e.reviewed_at IS NULL) >= 3 THEN\n      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_UNREVIEWED_LIMIT' USING ERRCODE = '42501';\n    END IF;\n    IF NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL OR NEW.review_outcome IS NOT NULL OR NEW.review_note IS NOT NULL THEN\n      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_OPENS_UNREVIEWED' USING ERRCODE = '42501';\n    END IF;\n    NEW.declared_at := at;\n    NEW.review_due_at := at + interval '7 days';\n    RETURN NEW;\n  END IF;\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF (to_jsonb(NEW) - ARRAY['reviewed_by','reviewed_at','review_outcome','review_note'])\n     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['reviewed_by','reviewed_at','review_outcome','review_note'])\n     OR OLD.reviewed_at IS NOT NULL THEN\n    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_REVIEWED_ONCE' USING ERRCODE = '42501';\n  END IF;\n  IF actor IS NULL OR NEW.reviewed_by IS DISTINCT FROM actor OR actor IN (g.requested_by, g.grantee_user_id)\n     OR actor IS NOT DISTINCT FROM g.decided_by THEN\n    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_INDEPENDENT_REVIEWER_REQUIRED' USING ERRCODE = '42501';\n  END IF;\n  IF g.status = 'requested' OR (g.status = 'approved' AND g.revoked_at IS NULL AND g.expires_at > at) THEN\n    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_ACCESS_STILL_LIVE' USING ERRCODE = '42501';\n  END IF;\n  NEW.reviewed_at := at;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_support_emergency_access",
        "name": "ue_support_emergency_guard",
        "function_name": "ue_support_emergency_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_support_emergency_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_support_emergency_access\n  FOR EACH ROW EXECUTE FUNCTION public.ue_support_emergency_guard();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0124_historical_import_reconciliation.sql",
        "sha256": "d0818df44b8ba6b68bd0989e29a67414ba058e62e7adc0089a00839e95f7dbae"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0126_import_source_retention.sql",
        "sha256": "e554a9a5ca0af822a69d58f25055f4850eb28df4d1acdc6f256eb54ec68cce82"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0128_governed_retention_and_privacy_notices.sql",
        "sha256": "260608c9af33638c9f78551545cc219e372d11c286c95ac3562d43d6919033c0"
      }
    ],
    "tables": [
      "ue_ingestion_historical_artefacts",
      "ue_ingestion_reconciliation_items"
    ],
    "functions": [
      {
        "name": "ue_ingestion_historical_artefact_guard",
        "body": "\nBEGIN\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION 'UE_INGESTION_HISTORICAL_ARTEFACT_IMMUTABLE' USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_ingestion_reconciliation_guard",
        "body": "\nDECLARE actor text := NULLIF(current_setting('app.current_user_id', true), '');\nBEGIN\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF TG_OP = 'INSERT' THEN\n    IF NEW.state <> 'open' THEN\n      RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_OPENS_UNDECIDED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  -- Retention (0126, 0128): a resolved item's source may be expired once, by the acting user, no sooner than the organization's\n  -- adopted retention period (never under 180 days) after it was resolved, and never while a legal hold covers it. The ciphertext becomes the expiry marker; its fingerprint, detail, decision and receipt stay.\n  IF OLD.state = 'resolved' AND OLD.source_expired_at IS NULL AND NEW.source_expired_at IS NOT NULL THEN\n    IF actor IS NULL OR NEW.source_expired_by IS DISTINCT FROM actor OR NEW.source_expired_at > clock_timestamp()\n       OR NEW.source_ciphertext <> 'expired:retention-v1'\n       OR OLD.resolved_at > clock_timestamp() - make_interval(days => greatest(180, coalesce((SELECT CASE WHEN jsonb_typeof(v.content->'classes'->'import_held_source'->'retainDays') = 'number'\n         THEN (v.content->'classes'->'import_held_source'->>'retainDays')::integer END FROM public.ue_governance_instrument_versions v\n         WHERE v.organization_id = OLD.organization_id AND v.instrument_kind = 'policy' AND v.instrument_key = 'retention'\n           AND v.approved_at IS NOT NULL AND v.content->>'schema' = 'ue.retention.v1' ORDER BY v.version DESC LIMIT 1), 180)))\n       OR EXISTS (SELECT 1 FROM public.ue_legal_holds h WHERE h.organization_id = OLD.organization_id AND h.released_at IS NULL\n         AND 'import_held_source' = ANY (h.data_classes) AND (h.resource_ids IS NULL OR OLD.batch_id = ANY (h.resource_ids)))\n       OR (to_jsonb(NEW) - ARRAY['source_ciphertext','source_expired_at','source_expired_by'])\n          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['source_ciphertext','source_expired_at','source_expired_by']) THEN\n      RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_RETENTION_REFUSED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF (to_jsonb(NEW) - ARRAY['state','decision','decision_mapping','decision_reason','decided_by','decided_at','operation_id','receipt_digest','replay_batch_id','resolved_at'])\n     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state','decision','decision_mapping','decision_reason','decided_by','decided_at','operation_id','receipt_digest','replay_batch_id','resolved_at']) THEN\n    RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_SOURCE_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  IF OLD.state = 'open' AND NEW.state IN ('decided', 'resolved') THEN\n    -- The decision and resolution instants are this transaction's (0126): a backdated resolution would shorten retention.\n    IF actor IS NULL OR NEW.decided_by IS DISTINCT FROM actor OR NEW.decided_at > clock_timestamp()\n       OR NEW.decided_at < transaction_timestamp()\n       OR (NEW.resolved_at IS NOT NULL AND (NEW.resolved_at < transaction_timestamp() OR NEW.resolved_at > clock_timestamp()))\n       OR EXISTS (SELECT 1 FROM public.ingestion_batches b WHERE b.id = OLD.batch_id AND b.created_by = actor) THEN\n      RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_REVIEWER_REQUIRED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF OLD.state = 'decided' AND NEW.state = 'resolved' AND NEW.replay_batch_id IS NOT NULL\n     AND NEW.resolved_at >= transaction_timestamp() AND NEW.resolved_at <= clock_timestamp()\n     AND (to_jsonb(NEW) - ARRAY['state','replay_batch_id','resolved_at']) = (to_jsonb(OLD) - ARRAY['state','replay_batch_id','resolved_at']) THEN\n    RETURN NEW;\n  END IF;\n  RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_DECIDED_ONCE' USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_ingestion_historical_artefacts",
        "name": "ue_ingestion_historical_artefacts_immutable",
        "function_name": "ue_ingestion_historical_artefact_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_historical_artefacts_immutable BEFORE UPDATE OR DELETE ON public.ue_ingestion_historical_artefacts\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_historical_artefact_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_ingestion_reconciliation_items",
        "name": "ue_ingestion_reconciliation_guard",
        "function_name": "ue_ingestion_reconciliation_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_ingestion_reconciliation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_ingestion_reconciliation_items\n  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_reconciliation_guard();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0092_inbound_signed_delivery.sql",
        "sha256": "2873f18a9a93f2bd1d0a9c846d87e5a81c99d153d27203b97b5ec5007bf2d4cd"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0123_inbound_payload_retention.sql",
        "sha256": "d8e1f2de2f5253dc31e186ac2a72062d179ab771a455ef9315f9dc845839f0c9"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0128_governed_retention_and_privacy_notices.sql",
        "sha256": "260608c9af33638c9f78551545cc219e372d11c286c95ac3562d43d6919033c0"
      }
    ],
    "tables": [
      "ue_integration_inbound_deliveries",
      "ue_integration_mapping_adoptions",
      "ue_integration_quarantine_resolutions",
      "ue_integration_source_credentials"
    ],
    "functions": [
      {
        "name": "ue_integration_decision_guard",
        "body": "\nBEGIN\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION 'UE_INTEGRATION_DECISION_IMMUTABLE:%', TG_TABLE_NAME USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_integration_quarantine_resolution_insert_guard",
        "body": "\nBEGIN\n  IF NOT EXISTS (\n    SELECT 1 FROM public.ue_integration_inbound_receipts r\n    WHERE r.id = NEW.receipt_id AND r.organization_id = NEW.organization_id AND r.status = 'quarantined'\n  ) THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_RECEIPT_NOT_QUARANTINED' USING ERRCODE = '42501';\n  END IF;\n  IF NEW.target_case_id IS NOT NULL AND NOT EXISTS (\n    SELECT 1 FROM public.grievances g WHERE g.id = NEW.target_case_id AND g.organization_id = NEW.organization_id\n  ) THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_RESOLUTION_TARGET_MISSING' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_integration_credential_guard",
        "body": "\nBEGIN\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_CREDENTIAL_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF (to_jsonb(NEW) - ARRAY['status','revoked_by','revoked_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','revoked_by','revoked_at'])\n     OR OLD.status = 'revoked' THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_CREDENTIAL_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_integration_delivery_guard",
        "body": "\nBEGIN\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_DELIVERY_RETAINED' USING ERRCODE = '42501';\n  END IF;\n  IF OLD.status = 'executed' AND OLD.payload_expired_at IS NULL AND NEW.payload_expired_at IS NOT NULL THEN\n    IF NEW.payload <> '{}'::jsonb OR NEW.payload_expired_by IS DISTINCT FROM NULLIF(current_setting('app.current_user_id', true), '')\n       OR NEW.payload_expired_at > clock_timestamp()\n       OR OLD.executed_at > clock_timestamp() - make_interval(days => greatest(180, coalesce((SELECT CASE WHEN jsonb_typeof(v.content->'classes'->'inbound_payload'->'retainDays') = 'number'\n         THEN (v.content->'classes'->'inbound_payload'->>'retainDays')::integer END FROM public.ue_governance_instrument_versions v\n         WHERE v.organization_id = OLD.organization_id AND v.instrument_kind = 'policy' AND v.instrument_key = 'retention'\n           AND v.approved_at IS NOT NULL AND v.content->>'schema' = 'ue.retention.v1' ORDER BY v.version DESC LIMIT 1), 180)))\n       OR EXISTS (SELECT 1 FROM public.ue_legal_holds h WHERE h.organization_id = OLD.organization_id AND h.released_at IS NULL\n         AND 'inbound_payload' = ANY (h.data_classes) AND (h.resource_ids IS NULL OR OLD.source_id = ANY (h.resource_ids)))\n       OR (to_jsonb(NEW) - ARRAY['payload','payload_expired_at','payload_expired_by'])\n          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['payload','payload_expired_at','payload_expired_by']) THEN\n      RAISE EXCEPTION 'UE_INTEGRATION_DELIVERY_RETENTION_REFUSED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF OLD.status <> 'pending' OR NEW.status <> 'executed'\n     OR (to_jsonb(NEW) - ARRAY['status','receipt_id','executed_by','executed_at'])\n        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','receipt_id','executed_by','executed_at']) THEN\n    RAISE EXCEPTION 'UE_INTEGRATION_DELIVERY_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_integration_mapping_adoptions",
        "name": "ue_integration_mapping_adoptions_immutable",
        "function_name": "ue_integration_decision_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_mapping_adoptions_immutable BEFORE UPDATE OR DELETE ON public.ue_integration_mapping_adoptions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_decision_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_integration_quarantine_resolutions",
        "name": "ue_integration_quarantine_resolutions_immutable",
        "function_name": "ue_integration_decision_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_quarantine_resolutions_immutable BEFORE UPDATE OR DELETE ON public.ue_integration_quarantine_resolutions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_decision_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_integration_quarantine_resolutions",
        "name": "ue_integration_quarantine_resolution_insert_guard",
        "function_name": "ue_integration_quarantine_resolution_insert_guard",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_quarantine_resolution_insert_guard BEFORE INSERT ON public.ue_integration_quarantine_resolutions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_quarantine_resolution_insert_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_integration_source_credentials",
        "name": "ue_integration_credential_guard",
        "function_name": "ue_integration_credential_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_credential_guard BEFORE UPDATE OR DELETE ON public.ue_integration_source_credentials\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_credential_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_integration_inbound_deliveries",
        "name": "ue_integration_delivery_guard",
        "function_name": "ue_integration_delivery_guard",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_integration_delivery_guard BEFORE UPDATE OR DELETE ON public.ue_integration_inbound_deliveries\n  FOR EACH ROW EXECUTE FUNCTION public.ue_integration_delivery_guard();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0093_governance_instrument_versions.sql",
        "sha256": "9e8b01f8038368664d8b0c510d9e4eb1366a1a5893e15582611c9291f7a60f02"
      }
    ],
    "tables": [
      "ue_governance_instrument_versions"
    ],
    "functions": [
      {
        "name": "ue_governance_instrument_version_insert",
        "body": "\nDECLARE\n  latest integer;\nBEGIN\n  IF NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL THEN\n    RAISE EXCEPTION 'INSTRUMENT_VERSION_APPROVED_ON_INSERT: a version is approved only after it is recorded' USING ERRCODE = 'check_violation';\n  END IF;\n  SELECT max(v.version) INTO latest FROM public.ue_governance_instrument_versions v\n   WHERE v.organization_id = NEW.organization_id AND v.instrument_kind = NEW.instrument_kind AND v.instrument_key = NEW.instrument_key;\n  IF NEW.version <> coalesce(latest, 0) + 1 THEN\n    RAISE EXCEPTION 'INSTRUMENT_VERSION_NOT_NEXT: version % does not follow %', NEW.version, coalesce(latest, 0) USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_governance_instrument_version_approve_once",
        "body": "\nDECLARE\n  approval text[] := ARRAY['approved_by', 'approved_at'];\nBEGIN\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'INSTRUMENT_VERSION_APPEND_ONLY: versions are never deleted' USING ERRCODE = 'check_violation';\n  END IF;\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF OLD.approved_at IS NOT NULL THEN\n    RAISE EXCEPTION 'INSTRUMENT_VERSION_ALREADY_APPROVED: an approved version is immutable' USING ERRCODE = 'check_violation';\n  END IF;\n  IF (to_jsonb(OLD) - approval) IS DISTINCT FROM (to_jsonb(NEW) - approval) OR NEW.approved_at IS NULL THEN\n    RAISE EXCEPTION 'INSTRUMENT_VERSION_APPEND_ONLY: only an approval may be recorded on a version' USING ERRCODE = 'check_violation';\n  END IF;\n  IF EXISTS (\n    SELECT 1 FROM public.ue_governance_instrument_versions v\n     WHERE v.organization_id = NEW.organization_id AND v.instrument_kind = NEW.instrument_kind AND v.instrument_key = NEW.instrument_key\n       AND v.version > NEW.version AND v.approved_at IS NOT NULL\n  ) THEN\n    RAISE EXCEPTION 'INSTRUMENT_VERSION_STALE: a newer version of this instrument is already approved' USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_governance_instrument_versions",
        "name": "ue_governance_instrument_versions_insert",
        "function_name": "ue_governance_instrument_version_insert",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_governance_instrument_versions_insert BEFORE INSERT ON public.ue_governance_instrument_versions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_governance_instrument_version_insert();",
        "args_hex": ""
      },
      {
        "table_name": "ue_governance_instrument_versions",
        "name": "ue_governance_instrument_versions_approve_once",
        "function_name": "ue_governance_instrument_version_approve_once",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_governance_instrument_versions_approve_once BEFORE UPDATE OR DELETE ON public.ue_governance_instrument_versions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_governance_instrument_version_approve_once();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0099_governance_trusteeships.sql",
        "sha256": "f7eff935e7f291a245e9ce6fd7b3f941fd2e6f83cc251502cb20512af55421a9"
      }
    ],
    "tables": [
      "ue_governance_trusteeships"
    ],
    "functions": [
      {
        "name": "ue_governance_trusteeship_transition",
        "body": "\nDECLARE\n  activation text[] := ARRAY['status', 'activated_at', 'activated_by'];\n  ending text[] := ARRAY['status', 'end_approval_request_id', 'ended_at', 'ended_by', 'end_reason', 'restored_mandate_ids', 'revoked_mandate_ids'];\nBEGIN\n  IF TG_OP = 'DELETE' THEN\n    RAISE EXCEPTION 'TRUSTEESHIP_APPEND_ONLY: a trusteeship is never deleted' USING ERRCODE = 'check_violation';\n  END IF;\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF OLD.status = 'pending' AND NEW.status = 'active' AND (to_jsonb(OLD) - activation) = (to_jsonb(NEW) - activation) THEN\n    RETURN NEW;\n  END IF;\n  IF OLD.status = 'active' AND NEW.status = 'ended' AND (to_jsonb(OLD) - ending) = (to_jsonb(NEW) - ending) THEN\n    RETURN NEW;\n  END IF;\n  RAISE EXCEPTION 'TRUSTEESHIP_TRANSITION_REFUSED: % -> % may change only its own transition fields', OLD.status, NEW.status USING ERRCODE = 'check_violation';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_governance_trusteeships",
        "name": "ue_governance_trusteeships_transition",
        "function_name": "ue_governance_trusteeship_transition",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_governance_trusteeships_transition BEFORE UPDATE OR DELETE ON public.ue_governance_trusteeships\n  FOR EACH ROW EXECUTE FUNCTION public.ue_governance_trusteeship_transition();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0094_procedural_rules.sql",
        "sha256": "42d6117ab33f06664610d4c1201fadd83e0928faf93eb6d2392516e2922be495"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0095_representation_workflows.sql",
        "sha256": "40ae6b8d382098aaeafe7cc14e50398670b1eb01a9961f5312476391dfc68446"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0097_grievance_handoff_packets.sql",
        "sha256": "bccd668a5920eed621672a4b21152388fe9f27e5792044a1179f234601637b61"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0104_case_procedure_sources.sql",
        "sha256": "0c062fdce555e45c612660ad4e643e5efcfdedac89426d3aa4c767fff862c0d2"
      }
    ],
    "tables": [
      "claim_deadlines",
      "deadline_reassignment_convergence",
      "deadline_reminders",
      "grievance_deadlines",
      "grievance_group_participants",
      "grievance_handoff_packets",
      "grievance_procedural_exceptions",
      "grievance_procedural_facts",
      "grievance_procedure_bindings",
      "grievance_representation_records",
      "procedural_holiday_calendars",
      "procedural_rule_lifecycle_events",
      "procedural_rule_sets",
      "procedural_rule_sources"
    ],
    "functions": [
      {
        "name": "procedural_grievance_same_org",
        "body": "\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM public.grievances g WHERE g.id = NEW.grievance_id AND g.organization_id = NEW.organization_id) THEN\n    RAISE EXCEPTION '%: grievance % is not in organization %', TG_TABLE_NAME, NEW.grievance_id, NEW.organization_id USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "procedural_versioned_rule_guard",
        "body": "\nDECLARE\n  allowed boolean;\n  old_content jsonb := to_jsonb(OLD) - ARRAY['status','reviewed_by','reviewed_at','adopted_by','adopted_at','closed_by','closed_at'];\n  new_content jsonb := to_jsonb(NEW) - ARRAY['status','reviewed_by','reviewed_at','adopted_by','adopted_at','closed_by','closed_at'];\nBEGIN\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF OLD.status <> 'draft' AND old_content IS DISTINCT FROM new_content THEN\n    RAISE EXCEPTION '%: content is frozen once a version leaves draft; create a new version', TG_TABLE_NAME USING ERRCODE = 'check_violation';\n  END IF;\n  IF OLD.id IS DISTINCT FROM NEW.id OR OLD.organization_id IS DISTINCT FROM NEW.organization_id OR OLD.drafted_by IS DISTINCT FROM NEW.drafted_by OR OLD.origin IS DISTINCT FROM NEW.origin THEN\n    RAISE EXCEPTION '%: identity and authorship cannot change', TG_TABLE_NAME USING ERRCODE = 'check_violation';\n  END IF;\n  IF NEW.status IS DISTINCT FROM OLD.status THEN\n    allowed := (OLD.status, NEW.status) IN (('draft','reviewed'),('draft','retired'),('reviewed','adopted'),('reviewed','draft'),('reviewed','retired'),('adopted','superseded'),('adopted','retired'));\n    IF NOT allowed THEN\n      RAISE EXCEPTION '%: a version cannot move from % to %', TG_TABLE_NAME, OLD.status, NEW.status USING ERRCODE = 'check_violation';\n    END IF;\n  END IF;\n  IF OLD.status IN ('superseded','retired') THEN\n    RAISE EXCEPTION '%: a closed version cannot change', TG_TABLE_NAME USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "procedural_append_only",
        "body": "\nBEGIN\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION '%: rows are append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "procedural_void_only",
        "body": "\nDECLARE\n  closing text[] := CASE WHEN TG_TABLE_NAME = 'grievance_procedure_bindings' THEN ARRAY['superseded_by','superseded_at'] ELSE ARRAY['voided_by','voided_at','void_reason'] END;\n  marker text := CASE WHEN TG_TABLE_NAME = 'grievance_procedure_bindings' THEN 'superseded_at' ELSE 'voided_at' END;\nBEGIN\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF (to_jsonb(OLD) ->> marker) IS NOT NULL THEN\n    RAISE EXCEPTION '%: a closed record cannot change', TG_TABLE_NAME USING ERRCODE = 'check_violation';\n  END IF;\n  IF (to_jsonb(OLD) - closing) IS DISTINCT FROM (to_jsonb(NEW) - closing) THEN\n    RAISE EXCEPTION '%: only the closing columns may be set', TG_TABLE_NAME USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "procedural_exception_guard",
        "body": "\nDECLARE\n  resolution_cols text[] := ARRAY['status','resolved_by','resolved_at','resolution'];\nBEGIN\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF OLD.status <> 'open' THEN\n    RAISE EXCEPTION 'grievance_procedural_exceptions: a resolved exception cannot change' USING ERRCODE = 'check_violation';\n  END IF;\n  IF (to_jsonb(OLD) - resolution_cols) IS DISTINCT FROM (to_jsonb(NEW) - resolution_cols) THEN\n    RAISE EXCEPTION 'grievance_procedural_exceptions: only the resolution may be recorded' USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "representation_grievance_same_org",
        "body": "\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM public.grievances g WHERE g.id = NEW.grievance_id AND g.organization_id = NEW.organization_id) THEN\n    RAISE EXCEPTION '%: grievance % is not in organization %', TG_TABLE_NAME, NEW.grievance_id, NEW.organization_id USING ERRCODE = 'check_violation';\n  END IF;\n  IF TG_TABLE_NAME = 'grievance_representation_records' AND (to_jsonb(NEW) ->> 'parent_record_id') IS NOT NULL AND NOT EXISTS (\n    SELECT 1 FROM public.grievance_representation_records p WHERE p.id = (to_jsonb(NEW) ->> 'parent_record_id')::uuid AND p.grievance_id = NEW.grievance_id AND p.organization_id = NEW.organization_id\n  ) THEN\n    RAISE EXCEPTION 'grievance_representation_records: the parent record belongs to another grievance' USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "representation_append_only",
        "body": "\nBEGIN\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION '%: rows are append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "representation_participant_withdraw_only",
        "body": "\nDECLARE\n  withdrawal text[] := ARRAY['withdrawn_at','withdrawn_recorded_by','withdrawal_reason','withdrawal_evidence_ref'];\nBEGIN\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF OLD.withdrawn_at IS NOT NULL THEN\n    RAISE EXCEPTION 'grievance_group_participants: a withdrawal is final' USING ERRCODE = 'check_violation';\n  END IF;\n  IF (to_jsonb(OLD) - withdrawal) IS DISTINCT FROM (to_jsonb(NEW) - withdrawal) THEN\n    RAISE EXCEPTION 'grievance_group_participants: only a withdrawal may be recorded' USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "grievance_handoff_packet_guard",
        "body": "\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM public.grievances g WHERE g.id = NEW.grievance_id AND g.organization_id = NEW.organization_id) THEN\n    RAISE EXCEPTION 'grievance_handoff_packets: grievance % is not in organization %', NEW.grievance_id, NEW.organization_id USING ERRCODE = 'check_violation';\n  END IF;\n  IF NEW.handoff_record_id IS NOT NULL AND NOT EXISTS (\n    SELECT 1 FROM public.grievance_representation_records r\n     WHERE r.id = NEW.handoff_record_id AND r.grievance_id = NEW.grievance_id AND r.organization_id = NEW.organization_id\n       AND r.record_kind = 'final_level_handoff'\n  ) THEN\n    RAISE EXCEPTION 'grievance_handoff_packets: the handoff record is not a final-level handoff of this grievance' USING ERRCODE = 'check_violation';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "grievance_handoff_packet_append_only",
        "body": "\nBEGIN\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION 'grievance_handoff_packets: rows are append-only' USING ERRCODE = 'check_violation';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "procedure_case_parent_guard_v2",
        "body": "\nDECLARE parent_id uuid := coalesce(NEW.claim_id,NEW.grievance_id); parent_record uuid;\nBEGIN\n  IF NOT ((NEW.case_kind='claim' AND NEW.claim_id IS NOT NULL AND NEW.grievance_id IS NULL)\n    OR (NEW.case_kind='grievance' AND NEW.grievance_id IS NOT NULL AND NEW.claim_id IS NULL)) THEN\n    RAISE EXCEPTION 'CASE_PROCEDURE_EXACT_PARENT_REQUIRED' USING ERRCODE='23514';\n  END IF;\n  IF NEW.case_kind='claim' THEN\n    IF NOT EXISTS (SELECT FROM public.claims c WHERE c.claim_id=NEW.claim_id AND c.organization_id=NEW.organization_id) THEN\n      RAISE EXCEPTION 'CASE_PROCEDURE_CLAIM_ORGANIZATION_MISMATCH' USING ERRCODE='23514';\n    END IF;\n  ELSIF NOT EXISTS (SELECT FROM public.grievances g WHERE g.id=NEW.grievance_id AND g.organization_id=NEW.organization_id) THEN\n    RAISE EXCEPTION 'CASE_PROCEDURE_GRIEVANCE_ORGANIZATION_MISMATCH' USING ERRCODE='23514';\n  END IF;\n  IF TG_TABLE_NAME='grievance_procedure_bindings' AND (to_jsonb(NEW)->>'agreement_id') IS NOT NULL THEN\n    IF NOT EXISTS (SELECT FROM public.collective_agreements a\n      WHERE a.id=(to_jsonb(NEW)->>'agreement_id')::uuid AND a.organization_id=NEW.organization_id) THEN\n      RAISE EXCEPTION 'CASE_PROCEDURE_AGREEMENT_ORGANIZATION_MISMATCH' USING ERRCODE='23514';\n    END IF;\n    IF NEW.case_kind='grievance' AND NOT EXISTS (SELECT FROM public.grievances g\n      WHERE g.id=NEW.grievance_id AND g.organization_id=NEW.organization_id AND g.cba_id=(to_jsonb(NEW)->>'agreement_id')::uuid) THEN\n      RAISE EXCEPTION 'CASE_PROCEDURE_FORMAL_AGREEMENT_MISMATCH' USING ERRCODE='23514';\n    END IF;\n  END IF;\n  IF TG_TABLE_NAME='grievance_representation_records' THEN\n    parent_record := (to_jsonb(NEW)->>'parent_record_id')::uuid;\n    IF parent_record IS NOT NULL AND NOT EXISTS (SELECT FROM public.grievance_representation_records p\n      WHERE p.id=parent_record AND p.organization_id=NEW.organization_id AND p.case_kind=NEW.case_kind\n        AND p.claim_id IS NOT DISTINCT FROM NEW.claim_id AND p.grievance_id IS NOT DISTINCT FROM NEW.grievance_id) THEN\n      RAISE EXCEPTION 'CASE_REPRESENTATION_PARENT_MISMATCH' USING ERRCODE='23514';\n    END IF;\n  ELSIF TG_TABLE_NAME='grievance_handoff_packets' THEN\n    parent_record := (to_jsonb(NEW)->>'handoff_record_id')::uuid;\n    IF parent_record IS NOT NULL AND NOT EXISTS (SELECT FROM public.grievance_representation_records p\n      WHERE p.id=parent_record AND p.organization_id=NEW.organization_id AND p.case_kind=NEW.case_kind\n        AND p.claim_id IS NOT DISTINCT FROM NEW.claim_id AND p.grievance_id IS NOT DISTINCT FROM NEW.grievance_id\n        AND p.record_kind='final_level_handoff') THEN\n      RAISE EXCEPTION 'CASE_HANDOFF_RECORD_MISMATCH' USING ERRCODE='23514';\n    END IF;\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "procedure_deadline_guard_v2",
        "body": "\nBEGIN\n  IF TG_TABLE_NAME NOT IN ('claim_deadlines','grievance_deadlines') THEN\n    RAISE EXCEPTION 'CASE_DEADLINE_SOURCE_TABLE_REQUIRED' USING ERRCODE='23514';\n  END IF;\n  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CASE_DEADLINE_EVIDENCE_RETAINED' USING ERRCODE='23514'; END IF;\n  IF TG_OP='UPDATE' THEN\n    IF TG_TABLE_NAME='claim_deadlines' THEN\n      IF NEW.claim_id IS DISTINCT FROM OLD.claim_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN\n        RAISE EXCEPTION 'CASE_DEADLINE_PARENT_IMMUTABLE' USING ERRCODE='23514';\n      END IF;\n    ELSIF TG_TABLE_NAME='grievance_deadlines' THEN\n      IF NEW.grievance_id IS DISTINCT FROM OLD.grievance_id THEN\n        RAISE EXCEPTION 'CASE_DEADLINE_PARENT_IMMUTABLE' USING ERRCODE='23514';\n      END IF;\n    END IF;\n    IF NEW.due_date IS DISTINCT FROM OLD.due_date AND NOT (\n      (OLD.confirmation_status='SYSTEM_CALCULATED' AND NEW.confirmation_status='SYSTEM_CALCULATED'\n        AND OLD.confirmed_at IS NULL AND OLD.override_at IS NULL)\n      OR (NEW.confirmation_status='HUMAN_CONFIRMED' AND NEW.confirmed_at IS NOT NULL\n        AND (NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at OR NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by))\n      OR (NEW.confirmation_status='OVERRIDDEN' AND NEW.override_at IS NOT NULL\n        AND (NEW.override_at IS DISTINCT FROM OLD.override_at OR NEW.override_by IS DISTINCT FROM OLD.override_by))\n    ) THEN RAISE EXCEPTION 'CASE_DEADLINE_DATE_DECISION_REQUIRED' USING ERRCODE='23514'; END IF;\n    IF OLD.confirmation_status='SUPERSEDED' AND to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN\n      RAISE EXCEPTION 'CASE_DEADLINE_SUPERSEDED_IMMUTABLE' USING ERRCODE='23514';\n    END IF;\n    IF (OLD.calculated_due_date IS DISTINCT FROM NEW.calculated_due_date\n      OR OLD.calculation_provenance IS DISTINCT FROM NEW.calculation_provenance)\n      AND NOT (OLD.confirmation_status='SYSTEM_CALCULATED' AND NEW.confirmation_status='SYSTEM_CALCULATED'\n        AND OLD.confirmed_at IS NULL AND OLD.override_at IS NULL) THEN\n      RAISE EXCEPTION 'CASE_DEADLINE_CONFIRMED_CALCULATION_IMMUTABLE' USING ERRCODE='23514';\n    END IF;\n  END IF;\n  -- Retained legacy rows are not silently recertified by a completion/lease update.\n  IF TG_OP='INSERT' OR NEW.confirmation_status IS DISTINCT FROM OLD.confirmation_status\n    OR NEW.calculated_due_date IS DISTINCT FROM OLD.calculated_due_date OR NEW.calculation_provenance IS DISTINCT FROM OLD.calculation_provenance\n    OR NEW.due_date IS DISTINCT FROM OLD.due_date\n    OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at OR NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by\n    OR NEW.override_due_date IS DISTINCT FROM OLD.override_due_date OR NEW.override_reason IS DISTINCT FROM OLD.override_reason\n    OR NEW.override_at IS DISTINCT FROM OLD.override_at OR NEW.override_by IS DISTINCT FROM OLD.override_by THEN\n    IF NEW.confirmation_status NOT IN ('LEGACY_RECORDED','SYSTEM_CALCULATED','HUMAN_CONFIRMED','OVERRIDDEN','SUPERSEDED') THEN\n      RAISE EXCEPTION 'CASE_DEADLINE_CONFIRMATION_STATE_REQUIRED' USING ERRCODE='23514';\n    ELSIF NEW.confirmation_status='SYSTEM_CALCULATED' AND (NEW.calculated_due_date IS NULL\n      OR NEW.due_date IS DISTINCT FROM NEW.calculated_due_date OR NEW.calculation_provenance IS NULL OR jsonb_typeof(NEW.calculation_provenance)<>'object' OR NEW.calculation_provenance='{}'::jsonb) THEN\n      RAISE EXCEPTION 'CASE_DEADLINE_CALCULATION_EVIDENCE_REQUIRED' USING ERRCODE='23514';\n    ELSIF NEW.confirmation_status IN ('HUMAN_CONFIRMED','OVERRIDDEN') AND (NEW.confirmed_at IS NULL OR coalesce(btrim(NEW.confirmed_by),'')='') THEN\n      RAISE EXCEPTION 'CASE_DEADLINE_CONFIRMATION_EVIDENCE_REQUIRED' USING ERRCODE='23514';\n    ELSIF NEW.confirmation_status='OVERRIDDEN' AND (NEW.override_due_date IS NULL OR NEW.override_at IS NULL\n      OR coalesce(btrim(NEW.override_by),'')='' OR coalesce(btrim(NEW.override_reason),'')='') THEN\n      RAISE EXCEPTION 'CASE_DEADLINE_OVERRIDE_EVIDENCE_REQUIRED' USING ERRCODE='23514';\n    ELSIF NEW.confirmation_status='SUPERSEDED' AND (NEW.superseded_at IS NULL OR coalesce(btrim(NEW.superseded_by),'')='') THEN\n      RAISE EXCEPTION 'CASE_DEADLINE_SUPERSESSION_EVIDENCE_REQUIRED' USING ERRCODE='23514';\n    END IF;\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "procedure_reminder_source_guard_v2",
        "body": "\nBEGIN\n  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CASE_REMINDER_EVIDENCE_RETAINED' USING ERRCODE='23514'; END IF;\n  IF TG_OP='UPDATE' THEN\n    IF OLD.first_dispatch_at IS NOT NULL OR OLD.delivery_intent IS NOT NULL THEN\n      IF NEW.first_dispatch_at IS DISTINCT FROM OLD.first_dispatch_at OR NEW.delivery_intent IS DISTINCT FROM OLD.delivery_intent THEN\n        RAISE EXCEPTION 'CASE_REMINDER_DISPATCH_INTENT_IMMUTABLE' USING ERRCODE='23514';\n      END IF;\n    ELSIF NEW.first_dispatch_at IS NOT NULL OR NEW.delivery_intent IS NOT NULL THEN\n      IF current_user<>'union_eyes_system' OR NEW.first_dispatch_at IS NULL OR NOT isfinite(NEW.first_dispatch_at)\n        OR NEW.first_dispatch_at>clock_timestamp() OR NEW.delivery_intent IS NULL OR jsonb_typeof(NEW.delivery_intent)<>'object'\n        OR NEW.delivery_intent='{}'::jsonb THEN\n        RAISE EXCEPTION 'CASE_REMINDER_SYSTEM_DISPATCH_INTENT_REQUIRED' USING ERRCODE='42501';\n      END IF;\n      IF NEW.authority_capability IS NULL OR NEW.delivery_intent->>'purpose' IS DISTINCT FROM 'deadline_reminder_email_v1'\n        OR jsonb_typeof(NEW.delivery_intent->'version') IS DISTINCT FROM 'number' OR NEW.delivery_intent->>'version' IS DISTINCT FROM '1'\n        OR NEW.delivery_intent->>'reminderId' IS DISTINCT FROM NEW.id::text\n        OR NEW.delivery_intent->>'organizationId' IS DISTINCT FROM NEW.organization_id::text\n        OR NEW.delivery_intent->>'sourceTable' IS DISTINCT FROM NEW.source_table\n        OR NEW.delivery_intent->>'sourceDeadlineId' IS DISTINCT FROM NEW.source_deadline_id::text\n        OR NEW.delivery_intent->>'recipientUserId' IS DISTINCT FROM NEW.recipient_user_id\n        OR NEW.delivery_intent->>'recipientRole' IS DISTINCT FROM NEW.recipient_role\n        OR NEW.delivery_intent->>'recipientEmailHash' IS DISTINCT FROM NEW.recipient_email_hash\n        OR NEW.delivery_intent->>'authorityCapabilityHash' IS DISTINCT FROM encode(sha256(convert_to(NEW.authority_capability,'UTF8')),'hex')\n        OR NEW.delivery_intent->>'provider' IS DISTINCT FROM 'resend'\n        OR (NEW.delivery_intent->>'createdAt')::timestamptz IS DISTINCT FROM NEW.first_dispatch_at\n        OR (NEW.delivery_intent->>'expiresAt')::timestamptz IS NULL\n        OR (NEW.delivery_intent->>'expiresAt')::timestamptz<=NEW.first_dispatch_at\n        OR (NEW.delivery_intent->>'expiresAt')::timestamptz>NEW.first_dispatch_at+interval '23 hours'\n        OR coalesce(btrim(NEW.delivery_intent->>'idempotencyKey'),'')=''\n        OR coalesce(btrim(NEW.delivery_intent->>'seal'),'')=''\n        OR jsonb_typeof(NEW.delivery_intent->'mail') IS DISTINCT FROM 'object' THEN\n        RAISE EXCEPTION 'CASE_REMINDER_DISPATCH_INTENT_BINDING_REQUIRED' USING ERRCODE='23514';\n      END IF;\n    END IF;\n    IF NEW.source_table IS DISTINCT FROM OLD.source_table OR NEW.source_deadline_id IS DISTINCT FROM OLD.source_deadline_id\n      OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN\n      RAISE EXCEPTION 'CASE_REMINDER_SOURCE_IMMUTABLE' USING ERRCODE='23514';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF NEW.first_dispatch_at IS NOT NULL OR NEW.delivery_intent IS NOT NULL THEN\n    RAISE EXCEPTION 'CASE_REMINDER_DISPATCH_START_REQUIRES_COMMITTED_QUEUE' USING ERRCODE='23514';\n  END IF;\n  IF NEW.source_table='claim_deadlines' THEN\n    IF NOT EXISTS (SELECT FROM public.claim_deadlines d WHERE d.id=NEW.source_deadline_id AND d.organization_id=NEW.organization_id) THEN\n      RAISE EXCEPTION 'CASE_REMINDER_PRIMARY_SOURCE_ORGANIZATION_MISMATCH' USING ERRCODE='23514';\n    END IF;\n  ELSIF NEW.source_table='grievance_deadlines' THEN\n    IF NOT EXISTS (SELECT FROM public.grievance_deadlines d JOIN public.grievances g ON g.id=d.grievance_id\n      WHERE d.id=NEW.source_deadline_id AND g.organization_id=NEW.organization_id) THEN\n      RAISE EXCEPTION 'CASE_REMINDER_FORMAL_SOURCE_ORGANIZATION_MISMATCH' USING ERRCODE='23514';\n    END IF;\n  ELSE RAISE EXCEPTION 'CASE_REMINDER_SOURCE_KIND_REQUIRED' USING ERRCODE='23514';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "procedure_reassignment_guard_v2",
        "body": "\nDECLARE mutable text[] := ARRAY['status','attempt_count','last_error','last_attempted_at','converged_at','updated_at'];\nBEGIN\n  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CASE_REASSIGNMENT_EVIDENCE_RETAINED' USING ERRCODE='42501'; END IF;\n  IF TG_OP='UPDATE' THEN\n    IF to_jsonb(NEW)=to_jsonb(OLD) THEN RETURN NEW; END IF;\n    IF current_user<>'union_eyes_system' OR OLD.status<>'pending'\n      OR NEW.status NOT IN ('pending','converged')\n      OR (to_jsonb(NEW)-mutable) IS DISTINCT FROM (to_jsonb(OLD)-mutable)\n      OR NEW.attempt_count<OLD.attempt_count OR NEW.attempt_count>OLD.attempt_count+1\n      OR (NEW.status='converged' AND NEW.converged_at IS NULL)\n      OR (NEW.status='pending' AND NEW.converged_at IS NOT NULL) THEN\n      RAISE EXCEPTION 'CASE_REASSIGNMENT_IMMUTABLE_OR_SYSTEM_SETTLEMENT_REQUIRED' USING ERRCODE='42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF NEW.status<>'pending' OR NEW.attempt_count<>0 OR NEW.last_error IS NOT NULL\n    OR NEW.last_attempted_at IS NOT NULL OR NEW.converged_at IS NOT NULL THEN\n    RAISE EXCEPTION 'CASE_REASSIGNMENT_INITIAL_PENDING_REQUIRED' USING ERRCODE='23514';\n  END IF;\n  IF NEW.case_kind='claim' AND NEW.claim_id IS NOT NULL AND NEW.grievance_id IS NULL THEN\n    IF NOT EXISTS (SELECT FROM public.claims c WHERE c.claim_id=NEW.claim_id AND c.organization_id=NEW.organization_id) THEN\n      RAISE EXCEPTION 'CASE_REASSIGNMENT_PRIMARY_PARENT_REQUIRED' USING ERRCODE='23514';\n    END IF;\n  ELSIF NEW.case_kind='grievance' AND NEW.grievance_id IS NOT NULL AND NEW.claim_id IS NULL THEN\n    IF NOT EXISTS (SELECT FROM public.grievances g WHERE g.id=NEW.grievance_id AND g.organization_id=NEW.organization_id) THEN\n      RAISE EXCEPTION 'CASE_REASSIGNMENT_FORMAL_PARENT_REQUIRED' USING ERRCODE='23514';\n    END IF;\n  ELSE RAISE EXCEPTION 'CASE_REASSIGNMENT_EXACT_PARENT_REQUIRED' USING ERRCODE='23514';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "procedural_rule_sources",
        "name": "procedural_rule_sources_append_only",
        "function_name": "procedural_append_only",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER procedural_rule_sources_append_only BEFORE UPDATE OR DELETE ON public.procedural_rule_sources\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "procedural_rule_lifecycle_events",
        "name": "procedural_rule_lifecycle_events_append_only",
        "function_name": "procedural_append_only",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER procedural_rule_lifecycle_events_append_only BEFORE UPDATE OR DELETE ON public.procedural_rule_lifecycle_events\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "procedural_rule_sets",
        "name": "procedural_rule_sets_guard",
        "function_name": "procedural_versioned_rule_guard",
        "tgtype": 19,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER procedural_rule_sets_guard BEFORE UPDATE ON public.procedural_rule_sets\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_versioned_rule_guard();",
        "args_hex": ""
      },
      {
        "table_name": "procedural_rule_sets",
        "name": "procedural_rule_sets_no_delete",
        "function_name": "procedural_append_only",
        "tgtype": 11,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER procedural_rule_sets_no_delete BEFORE DELETE ON public.procedural_rule_sets\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "procedural_holiday_calendars",
        "name": "procedural_holiday_calendars_guard",
        "function_name": "procedural_versioned_rule_guard",
        "tgtype": 19,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER procedural_holiday_calendars_guard BEFORE UPDATE ON public.procedural_holiday_calendars\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_versioned_rule_guard();",
        "args_hex": ""
      },
      {
        "table_name": "procedural_holiday_calendars",
        "name": "procedural_holiday_calendars_no_delete",
        "function_name": "procedural_append_only",
        "tgtype": 11,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER procedural_holiday_calendars_no_delete BEFORE DELETE ON public.procedural_holiday_calendars\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedure_bindings",
        "name": "grievance_procedure_bindings_void_only",
        "function_name": "procedural_void_only",
        "tgtype": 19,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedure_bindings_void_only BEFORE UPDATE ON public.grievance_procedure_bindings\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_void_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedure_bindings",
        "name": "grievance_procedure_bindings_no_delete",
        "function_name": "procedural_append_only",
        "tgtype": 11,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedure_bindings_no_delete BEFORE DELETE ON public.grievance_procedure_bindings\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedural_facts",
        "name": "grievance_procedural_facts_void_only",
        "function_name": "procedural_void_only",
        "tgtype": 19,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedural_facts_void_only BEFORE UPDATE ON public.grievance_procedural_facts\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_void_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedural_facts",
        "name": "grievance_procedural_facts_no_delete",
        "function_name": "procedural_append_only",
        "tgtype": 11,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedural_facts_no_delete BEFORE DELETE ON public.grievance_procedural_facts\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedural_exceptions",
        "name": "grievance_procedural_exceptions_guard",
        "function_name": "procedural_exception_guard",
        "tgtype": 19,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedural_exceptions_guard BEFORE UPDATE ON public.grievance_procedural_exceptions\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_exception_guard();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedural_exceptions",
        "name": "grievance_procedural_exceptions_no_delete",
        "function_name": "procedural_append_only",
        "tgtype": 11,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedural_exceptions_no_delete BEFORE DELETE ON public.grievance_procedural_exceptions\n  FOR EACH ROW EXECUTE FUNCTION public.procedural_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_group_participants",
        "name": "grievance_group_participants_withdraw_only",
        "function_name": "representation_participant_withdraw_only",
        "tgtype": 19,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_group_participants_withdraw_only BEFORE UPDATE ON public.grievance_group_participants\n  FOR EACH ROW EXECUTE FUNCTION public.representation_participant_withdraw_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_group_participants",
        "name": "grievance_group_participants_no_delete",
        "function_name": "representation_append_only",
        "tgtype": 11,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_group_participants_no_delete BEFORE DELETE ON public.grievance_group_participants\n  FOR EACH ROW EXECUTE FUNCTION public.representation_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_representation_records",
        "name": "grievance_representation_records_append_only",
        "function_name": "representation_append_only",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_representation_records_append_only BEFORE UPDATE OR DELETE ON public.grievance_representation_records\n  FOR EACH ROW EXECUTE FUNCTION public.representation_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_handoff_packets",
        "name": "grievance_handoff_packets_append_only",
        "function_name": "grievance_handoff_packet_append_only",
        "tgtype": 27,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_handoff_packets_append_only BEFORE UPDATE OR DELETE ON public.grievance_handoff_packets\n  FOR EACH ROW EXECUTE FUNCTION public.grievance_handoff_packet_append_only();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedure_bindings",
        "name": "grievance_procedure_bindings_same_org",
        "function_name": "procedure_case_parent_guard_v2",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedure_bindings_same_org BEFORE INSERT ON public.grievance_procedure_bindings FOR EACH ROW EXECUTE FUNCTION public.procedure_case_parent_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedural_facts",
        "name": "grievance_procedural_facts_same_org",
        "function_name": "procedure_case_parent_guard_v2",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedural_facts_same_org BEFORE INSERT ON public.grievance_procedural_facts FOR EACH ROW EXECUTE FUNCTION public.procedure_case_parent_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_procedural_exceptions",
        "name": "grievance_procedural_exceptions_same_org",
        "function_name": "procedure_case_parent_guard_v2",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_procedural_exceptions_same_org BEFORE INSERT ON public.grievance_procedural_exceptions FOR EACH ROW EXECUTE FUNCTION public.procedure_case_parent_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_group_participants",
        "name": "grievance_group_participants_same_org",
        "function_name": "procedure_case_parent_guard_v2",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_group_participants_same_org BEFORE INSERT ON public.grievance_group_participants FOR EACH ROW EXECUTE FUNCTION public.procedure_case_parent_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_representation_records",
        "name": "grievance_representation_records_same_org",
        "function_name": "procedure_case_parent_guard_v2",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_representation_records_same_org BEFORE INSERT ON public.grievance_representation_records FOR EACH ROW EXECUTE FUNCTION public.procedure_case_parent_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_handoff_packets",
        "name": "grievance_handoff_packets_guard",
        "function_name": "procedure_case_parent_guard_v2",
        "tgtype": 7,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_handoff_packets_guard BEFORE INSERT ON public.grievance_handoff_packets FOR EACH ROW EXECUTE FUNCTION public.procedure_case_parent_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "claim_deadlines",
        "name": "claim_deadlines_case_source_guard",
        "function_name": "procedure_deadline_guard_v2",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER claim_deadlines_case_source_guard BEFORE INSERT OR UPDATE OR DELETE ON public.claim_deadlines FOR EACH ROW EXECUTE FUNCTION public.procedure_deadline_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "grievance_deadlines",
        "name": "grievance_deadlines_case_source_guard",
        "function_name": "procedure_deadline_guard_v2",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER grievance_deadlines_case_source_guard BEFORE INSERT OR UPDATE OR DELETE ON public.grievance_deadlines FOR EACH ROW EXECUTE FUNCTION public.procedure_deadline_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "deadline_reminders",
        "name": "deadline_reminders_case_source_guard",
        "function_name": "procedure_reminder_source_guard_v2",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER deadline_reminders_case_source_guard BEFORE INSERT OR UPDATE OR DELETE ON public.deadline_reminders FOR EACH ROW EXECUTE FUNCTION public.procedure_reminder_source_guard_v2();",
        "args_hex": ""
      },
      {
        "table_name": "deadline_reassignment_convergence",
        "name": "deadline_reassignment_convergence_case_source_guard",
        "function_name": "procedure_reassignment_guard_v2",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER deadline_reassignment_convergence_case_source_guard BEFORE INSERT OR UPDATE OR DELETE ON public.deadline_reassignment_convergence FOR EACH ROW EXECUTE FUNCTION public.procedure_reassignment_guard_v2();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0103_member_history_integrity.sql",
        "sha256": "04dfaa96b3b870a979e4a886465ee6d36313ff80e28c8da4b7bfce05345bfec2"
      }
    ],
    "tables": [
      "member_history_events"
    ],
    "functions": [
      {
        "name": "ue_member_history_integrity_guard",
        "body": "\nDECLARE actor text; actor_rows integer; target_rows integer; prior public.member_history_events%ROWTYPE;\nBEGIN\n  IF TG_OP <> 'INSERT' THEN\n    RAISE EXCEPTION 'MEMBER_HISTORY_APPEND_ONLY: append an audited correction instead' USING ERRCODE='23514';\n  END IF;\n  IF NEW.identity_state <> 'canonical' THEN\n    RAISE EXCEPTION 'MEMBER_HISTORY_LEGACY_IDENTITY_UNRESOLVED' USING ERRCODE='23514';\n  END IF;\n  actor := nullif(current_setting('app.current_user_id', true), '');\n  IF actor IS NULL OR NEW.actor_id IS DISTINCT FROM actor OR NEW.created_by IS DISTINCT FROM actor\n    OR NEW.organization_id::text IS DISTINCT FROM nullif(current_setting('app.current_org_id', true), '') THEN\n    RAISE EXCEPTION 'MEMBER_HISTORY_SESSION_BINDING_REQUIRED' USING ERRCODE='42501';\n  END IF;\n  -- This existing auth-owned reader requires a live canonical session in this exact organization.\n  IF to_regprocedure('user_management.ue_authority_membership_rows(uuid,text[])') IS NULL THEN\n    RAISE EXCEPTION 'MEMBER_HISTORY_CANONICAL_IDENTITY_REQUIRED' USING ERRCODE='42501';\n  END IF;\n  SELECT count(*) INTO actor_rows FROM user_management.ue_authority_membership_rows(NEW.organization_id, ARRAY[actor]) m\n    WHERE m.user_id=actor AND m.organization_id=NEW.organization_id AND m.role='admin'\n      AND m.member_active AND m.user_active AND m.lifecycle_state='active';\n  SELECT count(*) INTO target_rows FROM user_management.ue_authority_membership_rows(NEW.organization_id, ARRAY[NEW.user_id]) m\n    WHERE m.user_id=NEW.user_id AND m.organization_id=NEW.organization_id;\n  IF actor_rows <> 1 OR target_rows <> 1 THEN\n    RAISE EXCEPTION 'MEMBER_HISTORY_CANONICAL_RECORDS_AUTHORITY_REQUIRED' USING ERRCODE='42501';\n  END IF;\n  IF NEW.created_at IS DISTINCT FROM transaction_timestamp() OR NEW.event_date > transaction_timestamp() THEN\n    RAISE EXCEPTION 'MEMBER_HISTORY_SERVER_TIMESTAMP_REQUIRED' USING ERRCODE='23514';\n  END IF;\n  IF NEW.supersedes_event_id IS NOT NULL THEN\n    PERFORM pg_advisory_xact_lock(hashtextextended('ue-member-history:' || NEW.organization_id::text || ':' || NEW.user_id, 0));\n    SELECT * INTO prior FROM public.member_history_events WHERE id=NEW.supersedes_event_id\n      AND organization_id=NEW.organization_id AND user_id=NEW.user_id AND identity_state='canonical';\n    IF NOT FOUND THEN\n      RAISE EXCEPTION 'MEMBER_HISTORY_CORRECTION_TARGET_NOT_FOUND' USING ERRCODE='23514';\n    END IF;\n    IF EXISTS (SELECT FROM public.member_history_events WHERE supersedes_event_id=prior.id) THEN\n      RAISE EXCEPTION 'MEMBER_HISTORY_CORRECTION_STALE' USING ERRCODE='23514';\n    END IF;\n    IF NEW.event_type IS DISTINCT FROM prior.event_type OR NEW.event_category IS DISTINCT FROM prior.event_category\n      OR NEW.event_date IS DISTINCT FROM prior.event_date OR NEW.event_data IS DISTINCT FROM prior.event_data\n      OR NEW.metadata IS DISTINCT FROM prior.metadata OR NEW.actor_name IS NOT NULL THEN\n      RAISE EXCEPTION 'MEMBER_HISTORY_CORRECTION_SCOPE: only description, title and member visibility may change' USING ERRCODE='23514';\n    END IF;\n  ELSIF NEW.event_type <> 'membership_observation' OR NEW.event_category <> 'membership'\n    OR NEW.event_data IS NOT NULL OR NEW.metadata IS NOT NULL OR NEW.actor_name IS NOT NULL THEN\n    RAISE EXCEPTION 'MEMBER_HISTORY_OBSERVATION_ONLY: notes never establish membership or case authority' USING ERRCODE='23514';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "member_history_events",
        "name": "member_history_integrity",
        "function_name": "ue_member_history_integrity_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER member_history_integrity BEFORE INSERT OR UPDATE OR DELETE ON public.member_history_events\n  FOR EACH ROW EXECUTE FUNCTION public.ue_member_history_integrity_guard();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0128_governed_retention_and_privacy_notices.sql",
        "sha256": "260608c9af33638c9f78551545cc219e372d11c286c95ac3562d43d6919033c0"
      }
    ],
    "tables": [
      "ue_legal_holds",
      "ue_privacy_incident_notices",
      "ue_retention_dispositions"
    ],
    "functions": [
      {
        "name": "ue_legal_hold_guard",
        "body": "\nDECLARE actor text := NULLIF(current_setting('app.current_user_id', true), '');\nBEGIN\n  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'UE_LEGAL_HOLD_RETAINED' USING ERRCODE = '42501'; END IF;\n  IF TG_OP = 'INSERT' THEN\n    IF actor IS NULL OR NEW.placed_by IS DISTINCT FROM actor OR NEW.released_at IS NOT NULL\n       OR NEW.placed_at < transaction_timestamp() OR NEW.placed_at > clock_timestamp() THEN\n      RAISE EXCEPTION 'UE_LEGAL_HOLD_PLACEMENT_REFUSED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF OLD.released_at IS NULL AND NEW.released_at IS NOT NULL AND actor IS NOT NULL AND NEW.released_by = actor AND actor <> OLD.placed_by\n     AND NEW.released_at >= transaction_timestamp() AND NEW.released_at <= clock_timestamp()\n     AND (to_jsonb(NEW) - ARRAY['released_by','released_at','release_reason']) = (to_jsonb(OLD) - ARRAY['released_by','released_at','release_reason']) THEN\n    RETURN NEW;\n  END IF;\n  RAISE EXCEPTION 'UE_LEGAL_HOLD_IMMUTABLE' USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_privacy_notice_guard",
        "body": "\nDECLARE actor text := NULLIF(current_setting('app.current_user_id', true), '');\nBEGIN\n  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'UE_PRIVACY_NOTICE_RETAINED' USING ERRCODE = '42501'; END IF;\n  IF TG_OP = 'INSERT' THEN\n    IF actor IS NULL OR NEW.prepared_by IS DISTINCT FROM actor OR NEW.approved_at IS NOT NULL OR NEW.delivered_at IS NOT NULL\n       OR NEW.failed_at IS NOT NULL OR NEW.acknowledged_at IS NOT NULL\n       OR NOT EXISTS (SELECT 1 FROM public.ue_operational_incidents i WHERE i.id = NEW.incident_id AND i.organization_id = NEW.organization_id\n         AND i.kind = 'privacy' AND i.status <> 'closed' AND i.privacy_review->>'decision' = 'notification_required') THEN\n      RAISE EXCEPTION 'UE_PRIVACY_NOTICE_PREPARATION_REFUSED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF actor IS NOT NULL AND OLD.approved_at IS NULL AND OLD.failed_at IS NULL AND NEW.approved_at IS NOT NULL AND NEW.approved_by = actor\n     AND actor <> OLD.prepared_by AND NEW.approved_at <= clock_timestamp()\n     AND (to_jsonb(NEW) - ARRAY['approved_by','approved_at']) = (to_jsonb(OLD) - ARRAY['approved_by','approved_at']) THEN\n    RETURN NEW;\n  END IF;\n  IF actor IS NOT NULL AND OLD.approved_at IS NOT NULL AND OLD.delivered_at IS NULL AND OLD.failed_at IS NULL AND NEW.delivered_at IS NOT NULL\n     AND NEW.delivered_by = actor AND NEW.delivered_at <= clock_timestamp()\n     AND (to_jsonb(NEW) - ARRAY['delivered_by','delivered_at','delivery_method','delivery_evidence']) = (to_jsonb(OLD) - ARRAY['delivered_by','delivered_at','delivery_method','delivery_evidence']) THEN\n    RETURN NEW;\n  END IF;\n  IF actor IS NOT NULL AND OLD.delivered_at IS NULL AND OLD.failed_at IS NULL AND NEW.failed_at IS NOT NULL AND NEW.failed_at <= clock_timestamp()\n     AND (to_jsonb(NEW) - ARRAY['failed_at','failure_reason']) = (to_jsonb(OLD) - ARRAY['failed_at','failure_reason']) THEN\n    RETURN NEW;\n  END IF;\n  IF actor IS NOT NULL AND OLD.delivered_at IS NOT NULL AND OLD.acknowledged_at IS NULL AND NEW.acknowledged_at IS NOT NULL\n     AND NEW.acknowledged_at <= clock_timestamp()\n     AND (to_jsonb(NEW) - ARRAY['acknowledged_at','acknowledgment_evidence']) = (to_jsonb(OLD) - ARRAY['acknowledged_at','acknowledgment_evidence']) THEN\n    RETURN NEW;\n  END IF;\n  RAISE EXCEPTION 'UE_PRIVACY_NOTICE_TRANSITION_REFUSED' USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_retention_disposition_guard",
        "body": "\nBEGIN\n  IF TG_OP = 'INSERT' THEN\n    IF NEW.run_by IS DISTINCT FROM NULLIF(current_setting('app.current_user_id', true), '') THEN\n      RAISE EXCEPTION 'UE_RETENTION_DISPOSITION_ACTOR_REQUIRED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION 'UE_RETENTION_DISPOSITION_IMMUTABLE' USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_legal_holds",
        "name": "ue_legal_hold_guard",
        "function_name": "ue_legal_hold_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_legal_hold_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_legal_holds\n  FOR EACH ROW EXECUTE FUNCTION public.ue_legal_hold_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_privacy_incident_notices",
        "name": "ue_privacy_notice_guard",
        "function_name": "ue_privacy_notice_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_privacy_notice_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_privacy_incident_notices\n  FOR EACH ROW EXECUTE FUNCTION public.ue_privacy_notice_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_retention_dispositions",
        "name": "ue_retention_disposition_guard",
        "function_name": "ue_retention_disposition_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_retention_disposition_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_retention_dispositions\n  FOR EACH ROW EXECUTE FUNCTION public.ue_retention_disposition_guard();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0128_governed_retention_and_privacy_notices.sql",
        "sha256": "260608c9af33638c9f78551545cc219e372d11c286c95ac3562d43d6919033c0"
      },
      {
        "path": "apps/union-eyes/db/migrations-platform/0131_privacy_notification_inventory.sql",
        "sha256": "12f03c05595a2fb5bd9b0480f21f680e03ff487d5b07069ab316e14c7be12fa4"
      }
    ],
    "tables": [
      "ue_operational_incidents"
    ],
    "functions": [
      {
        "name": "ue_privacy_incident_closure_guard",
        "body": "\nDECLARE v record; population jsonb; recipient jsonb; decision text;\nBEGIN\n  IF NEW.kind <> 'privacy' OR NEW.status <> 'closed' OR OLD.status = 'closed' THEN RETURN NEW; END IF;\n  SELECT * INTO v FROM public.ue_governance_instrument_versions\n    WHERE organization_id = NEW.organization_id AND instrument_kind = 'policy'\n      AND instrument_key = 'privacy-notification.' || NEW.id::text AND approved_at IS NOT NULL\n    ORDER BY version DESC LIMIT 1;\n  IF NOT FOUND OR v.approved_by IS NULL OR v.approved_by = v.authored_by\n    OR v.approved_by = NEW.privacy_review->>'reviewerUserId'\n    OR v.approved_at > statement_timestamp()\n    OR (v.content - ARRAY['schema','incidentId','review','requiredRecipients']) <> '{}'::jsonb\n    OR v.content->>'schema' IS DISTINCT FROM 'ue.privacy-notification.v1'\n    OR v.content->>'incidentId' IS DISTINCT FROM NEW.id::text\n    OR v.content->'review' IS DISTINCT FROM NEW.privacy_review\n    OR NOT EXISTS (SELECT 1 FROM public.ue_authority_approval_requests r\n      JOIN public.ue_authority_approval_decisions d ON d.organization_id = r.organization_id AND d.approval_request_id = r.id\n      WHERE r.organization_id = NEW.organization_id AND r.id = v.approval_request_id\n        AND r.subject_type = 'instrument_version' AND r.subject_id = v.id AND r.status = 'satisfied'\n        AND d.decision = 'approved' AND d.authority_line_user_id = v.approved_by AND d.approver_user_id <> v.authored_by AND d.approver_user_id <> NEW.privacy_review->>'reviewerUserId') THEN\n    RAISE EXCEPTION 'UE_PRIVACY_NOTIFICATION_ASSESSMENT_REQUIRED' USING ERRCODE = '23514';\n  END IF;\n  population := v.content->'requiredRecipients';\n  decision := NEW.privacy_review->>'decision';\n  IF jsonb_typeof(population) IS DISTINCT FROM 'array' THEN\n    RAISE EXCEPTION 'UE_PRIVACY_NOTIFICATION_INVENTORY_INVALID' USING ERRCODE = '23514';\n  END IF;\n  IF jsonb_array_length(population) > 1000\n    OR decision NOT IN ('notification_required', 'notification_not_required') OR decision IS NULL\n    OR (decision = 'notification_required') IS DISTINCT FROM (jsonb_array_length(population) > 0)\n    OR (SELECT count(*) FROM jsonb_array_elements(population)) <>\n       (SELECT count(DISTINCT jsonb_build_array(r->>'recipientKind', r->>'recipientScope')) FROM jsonb_array_elements(population) r) THEN\n    RAISE EXCEPTION 'UE_PRIVACY_NOTIFICATION_INVENTORY_INVALID' USING ERRCODE = '23514';\n  END IF;\n  FOR recipient IN SELECT * FROM jsonb_array_elements(population) LOOP\n    IF jsonb_typeof(recipient) IS DISTINCT FROM 'object'\n      OR (recipient - ARRAY['recipientKind','recipientScope']) <> '{}'::jsonb\n      OR jsonb_typeof(recipient->'recipientKind') IS DISTINCT FROM 'string'\n      OR jsonb_typeof(recipient->'recipientScope') IS DISTINCT FROM 'string'\n      OR recipient->>'recipientKind' NOT IN ('supervisory_authority', 'affected_individuals', 'other_organization')\n      OR length(btrim(recipient->>'recipientScope')) NOT BETWEEN 3 AND 500 THEN\n      RAISE EXCEPTION 'UE_PRIVACY_NOTIFICATION_INVENTORY_INVALID' USING ERRCODE = '23514';\n    END IF;\n    IF NOT EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n\n      WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id\n        AND n.assessment_version_id = v.id\n        AND n.recipient_kind = recipient->>'recipientKind' AND n.recipient_scope = recipient->>'recipientScope'\n        AND n.approved_at IS NOT NULL AND n.approved_by <> n.prepared_by\n        AND n.delivered_at IS NOT NULL AND n.failed_at IS NULL AND n.delivered_by IS NOT NULL\n        AND length(btrim(n.delivery_method)) >= 3 AND length(btrim(n.delivery_evidence)) >= 10) THEN\n      RAISE EXCEPTION 'UE_PRIVACY_INCIDENT_NOTICES_UNRESOLVED' USING ERRCODE = '23514';\n    END IF;\n  END LOOP;\n  IF EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n\n    WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id AND n.delivered_at IS NULL AND n.failed_at IS NULL) THEN\n    RAISE EXCEPTION 'UE_PRIVACY_INCIDENT_NOTICES_UNRESOLVED' USING ERRCODE = '23514';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_operational_incidents",
        "name": "ue_privacy_incident_closure_guard",
        "function_name": "ue_privacy_incident_closure_guard",
        "tgtype": 19,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_privacy_incident_closure_guard BEFORE UPDATE ON public.ue_operational_incidents\n  FOR EACH ROW EXECUTE FUNCTION public.ue_privacy_incident_closure_guard();",
        "args_hex": ""
      }
    ]
  },
  {
    "source": "apps/union-eyes/db/auth/enterprise-workflow-guards.ts",
    "references": [
      {
        "path": "apps/union-eyes/db/migrations-platform/0129_governed_tenant_exit.sql",
        "sha256": "83a91a9ccd4f7d3486ae1719ba7011d8754aee6ba842285d12d2c9accc0d7752"
      }
    ],
    "tables": [
      "ue_tenant_exit_export_parts",
      "ue_tenant_exit_programmes"
    ],
    "functions": [
      {
        "name": "ue_tenant_exit_export_part_guard",
        "body": "\nBEGIN\n  IF TG_OP = 'INSERT' THEN\n    IF NULLIF(current_setting('app.current_user_id', true), '') IS NULL\n       OR NOT EXISTS (SELECT 1 FROM public.ue_tenant_exit_programmes p WHERE p.id = NEW.programme_id AND p.organization_id = NEW.organization_id AND p.phase = 'authorized') THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_PART_REFUSED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  RAISE EXCEPTION 'UE_TENANT_EXIT_PART_IMMUTABLE' USING ERRCODE = '42501';\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      },
      {
        "name": "ue_tenant_exit_programme_guard",
        "body": "\nDECLARE\n  actor text := NULLIF(current_setting('app.current_user_id', true), '');\n  step text[];\n  holds uuid[];\nBEGIN\n  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'UE_TENANT_EXIT_RETAINED' USING ERRCODE = '42501'; END IF;\n  IF TG_OP = 'INSERT' THEN\n    IF actor IS NULL OR NEW.proposed_by IS DISTINCT FROM actor OR NEW.phase <> 'proposed'\n       OR NEW.created_at < transaction_timestamp() OR NEW.created_at > clock_timestamp()\n       OR num_nonnulls(NEW.authorized_by, NEW.exported_by, NEW.delivered_by, NEW.revoked_by, NEW.cancelled_by) > 0\n       OR NOT EXISTS (SELECT 1 FROM public.ue_authority_approval_requests r\n         WHERE r.id = NEW.approval_request_id AND r.organization_id = NEW.organization_id AND r.subject_type = 'tenant_exit'\n           AND r.subject_id = NEW.id AND r.status = 'open' AND r.risk_class = 'critical' AND r.required_approvals >= 2\n           AND r.proposed_by::text = actor) THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_PROPOSAL_REFUSED' USING ERRCODE = '42501';\n    END IF;\n    RETURN NEW;\n  END IF;\n  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;\n  IF (NEW.id, NEW.organization_id, NEW.operation_id, NEW.reason, NEW.effective_at, NEW.proposed_by, NEW.approval_request_id, NEW.created_at)\n     IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.operation_id, OLD.reason, OLD.effective_at, OLD.proposed_by, OLD.approval_request_id, OLD.created_at) THEN\n    RAISE EXCEPTION 'UE_TENANT_EXIT_IDENTITY_IMMUTABLE' USING ERRCODE = '42501';\n  END IF;\n  IF actor IS NULL THEN RAISE EXCEPTION 'UE_TENANT_EXIT_ACTOR_REQUIRED' USING ERRCODE = '42501'; END IF;\n  IF OLD.phase IN ('proposed', 'authorized', 'exported', 'delivered') AND NEW.phase = 'cancelled' THEN\n    step := ARRAY['phase', 'cancelled_by', 'cancelled_at', 'cancel_reason'];\n    IF NEW.cancelled_by IS DISTINCT FROM actor OR NEW.cancelled_at < transaction_timestamp() OR NEW.cancelled_at > clock_timestamp() THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_CANCELLATION_REFUSED' USING ERRCODE = '42501';\n    END IF;\n  ELSIF OLD.phase = 'proposed' AND NEW.phase = 'authorized' THEN\n    step := ARRAY['phase', 'authorized_by', 'authorized_at'];\n    IF NEW.authorized_by IS DISTINCT FROM actor OR NEW.authorized_at < transaction_timestamp() OR NEW.authorized_at > clock_timestamp()\n       OR NOT EXISTS (SELECT 1 FROM public.ue_authority_approval_requests r\n         WHERE r.id = OLD.approval_request_id AND r.organization_id = OLD.organization_id AND r.subject_type = 'tenant_exit'\n           AND r.subject_id = OLD.id AND r.status = 'satisfied') THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_APPROVAL_REQUIRED' USING ERRCODE = '42501';\n    END IF;\n  ELSIF OLD.phase = 'authorized' AND NEW.phase = 'exported' THEN\n    step := ARRAY['phase', 'exported_by', 'exported_at', 'manifest', 'manifest_sha256', 'content_sha256', 'export_parts'];\n    IF NEW.exported_by IS DISTINCT FROM actor OR NEW.exported_at < transaction_timestamp() OR NEW.exported_at > clock_timestamp()\n       OR jsonb_typeof(NEW.manifest) <> 'object' OR jsonb_typeof(NEW.manifest->'parts') <> 'array'\n       OR NEW.manifest_sha256 <> encode(sha256(convert_to(NEW.manifest::text, 'UTF8')), 'hex')\n       OR jsonb_array_length(NEW.manifest->'parts') <> NEW.export_parts\n       OR NEW.export_parts <> (SELECT count(*) FROM public.ue_tenant_exit_export_parts p WHERE p.programme_id = OLD.id AND p.organization_id = OLD.organization_id)\n       OR (NEW.manifest->>'programmeId') IS DISTINCT FROM OLD.id::text OR (NEW.manifest->>'organizationId') IS DISTINCT FROM OLD.organization_id::text THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_EXPORT_REFUSED' USING ERRCODE = '42501';\n    END IF;\n  ELSIF OLD.phase = 'exported' AND NEW.phase = 'delivered' THEN\n    step := ARRAY['phase', 'delivered_by', 'delivered_at', 'recipient', 'receipt_sha256'];\n    IF NEW.delivered_by IS DISTINCT FROM actor OR NEW.delivered_at < transaction_timestamp() OR NEW.delivered_at > clock_timestamp()\n       OR length(btrim(NEW.recipient)) < 3 OR NEW.receipt_sha256 IS DISTINCT FROM OLD.content_sha256 THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_RECEIPT_REFUSED' USING ERRCODE = '42501';\n    END IF;\n  ELSIF OLD.phase = 'delivered' AND NEW.phase = 'access_revoked' THEN\n    step := ARRAY['phase', 'revoked_by', 'revoked_at', 'revocation', 'disposition_state', 'held_by'];\n    IF NEW.revoked_by IS DISTINCT FROM actor OR NEW.revoked_at < transaction_timestamp() OR NEW.revoked_at > clock_timestamp()\n       OR OLD.effective_at > clock_timestamp() OR jsonb_typeof(NEW.revocation) <> 'object' THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_REVOCATION_REFUSED' USING ERRCODE = '42501';\n    END IF;\n    IF EXISTS (SELECT 1 FROM public.ue_integration_sources s WHERE s.organization_id = OLD.organization_id AND s.status = 'active')\n       OR EXISTS (SELECT 1 FROM public.ue_integration_source_credentials c WHERE c.organization_id = OLD.organization_id AND c.status = 'active')\n       OR EXISTS (SELECT 1 FROM public.integration_api_keys k WHERE k.organization_id = OLD.organization_id AND k.revoked_at IS NULL AND k.is_active IS NOT FALSE)\n       OR EXISTS (SELECT 1 FROM public.integration_credential_bindings b WHERE b.organization_id = OLD.organization_id AND b.revoked_at IS NULL)\n       OR EXISTS (SELECT 1 FROM public.scim_configurations s WHERE s.organization_id = OLD.organization_id AND s.revoked_at IS NULL)\n       OR EXISTS (SELECT 1 FROM public.ue_support_access_grants g WHERE g.organization_id = OLD.organization_id AND g.status = 'approved'\n         AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()) THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_ACCESS_REMAINS' USING ERRCODE = '42501';\n    END IF;\n    SELECT array_agg(h.id ORDER BY h.id) INTO holds FROM public.ue_legal_holds h WHERE h.organization_id = OLD.organization_id AND h.released_at IS NULL;\n    IF NEW.disposition_state IS DISTINCT FROM (CASE WHEN holds IS NULL THEN 'authorized' ELSE 'held' END) OR NEW.held_by IS DISTINCT FROM holds THEN\n      RAISE EXCEPTION 'UE_TENANT_EXIT_DISPOSITION_MISSTATED' USING ERRCODE = '42501';\n    END IF;\n  ELSE\n    RAISE EXCEPTION 'UE_TENANT_EXIT_TRANSITION_REFUSED' USING ERRCODE = '42501';\n  END IF;\n  IF (to_jsonb(NEW) - step) IS DISTINCT FROM (to_jsonb(OLD) - step) THEN\n    RAISE EXCEPTION 'UE_TENANT_EXIT_STEP_EXCEEDED' USING ERRCODE = '42501';\n  END IF;\n  RETURN NEW;\nEND ",
        "returns": "trigger",
        "args": "",
        "volatility": "v",
        "language": "plpgsql",
        "path": "pg_catalog,public",
        "callable": false
      }
    ],
    "constraints": [],
    "triggers": [
      {
        "table_name": "ue_tenant_exit_export_parts",
        "name": "ue_tenant_exit_export_part_guard",
        "function_name": "ue_tenant_exit_export_part_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_tenant_exit_export_part_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_tenant_exit_export_parts\n  FOR EACH ROW EXECUTE FUNCTION public.ue_tenant_exit_export_part_guard();",
        "args_hex": ""
      },
      {
        "table_name": "ue_tenant_exit_programmes",
        "name": "ue_tenant_exit_programme_guard",
        "function_name": "ue_tenant_exit_programme_guard",
        "tgtype": 31,
        "tgdeferrable": false,
        "tginitdeferred": false,
        "definition": "CREATE TRIGGER ue_tenant_exit_programme_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_tenant_exit_programmes\n  FOR EACH ROW EXECUTE FUNCTION public.ue_tenant_exit_programme_guard();",
        "args_hex": ""
      }
    ]
  }
]

/** A candidate may contain only part of the PR stack. Select complete source-owned
 * relation families and fail closed if one family is only partially declared. */
export function currentEnterpriseWorkflowGuards(tables: readonly { name: string }[]): readonly PhysicalGuardContract[] {
  const names = new Set(tables.map(table => table.name))
  const recovery = PROOF_RECOVERY_TABLES.every(name => names.has(name))
  return ENTERPRISE_WORKFLOW_GUARDS.filter(contract => {
    if (contract === RETENTION_DECISION_FENCE && !names.has('ue_legal_holds')) return false
    if (!contract.tables.some(table => names.has(table))) return false
    const missing = contract.tables.filter(table => !names.has(table))
    if (missing.length) throw new Error('UE_ENTERPRISE_WORKFLOW_GUARD_RELATIONS_MISSING:' + missing.join(','))
    return true
  }).map(contract => contract === DECISION_PROOF_OBLIGATION_GUARDS && recovery ? {
    ...contract,
    references: [...contract.references, ...PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD.references],
    functions: [...contract.functions, ...PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD.functions],
    triggers: [...contract.triggers, ...PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD.triggers],
  } : contract)
}
