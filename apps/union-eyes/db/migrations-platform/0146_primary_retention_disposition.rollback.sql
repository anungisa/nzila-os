-- Prospective UNREGISTERED rollback refusal contract for 0146_primary_retention_disposition.
-- Removing a privacy/approval boundary or guessing shared-reader predecessor ACLs is unsafe.
-- Retained source, authorization and audit history must survive any reviewed compensation.
-- This file performs no DDL or evidence deletion.
DO $followon_rollback$ BEGIN
  RAISE EXCEPTION 'UE_0146_PRIMARY_RETENTION_DISPOSITION_ROLLBACK_REQUIRES_FROZEN_PREDECESSOR_COMPENSATION';
END $followon_rollback$;
