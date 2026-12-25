-- Prospective UNREGISTERED rollback refusal contract for 0136_privacy_notice_parent_authority.
-- Removing a privacy/approval boundary or guessing shared-reader predecessor ACLs is unsafe.
-- Retained source, authorization and audit history must survive any reviewed compensation.
-- This file performs no DDL or evidence deletion.
DO $followon_rollback$ BEGIN
  RAISE EXCEPTION 'UE_0136_PRIVACY_NOTICE_PARENT_AUTHORITY_ROLLBACK_REQUIRES_FROZEN_PREDECESSOR_COMPENSATION';
END $followon_rollback$;
