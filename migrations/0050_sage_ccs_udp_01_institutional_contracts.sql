-- Migration 0050: SAGE CCS-UDP-01 institutional contract persistence
--
-- Serialized after SAGE 0044 and after Union Eyes 0045–0049, which already
-- occupy those numbers. This file is SAGE-owned. It does not alter Union Eyes
-- tables or migrations.
--
-- Stores one fictional institutional-contract snapshot per SAGE workspace so
-- K1–K8 operator surfaces can reload state. RLS/org isolation matches later
-- SAGE tables (`org_id = current_setting('app.tenant_id')`).
--
-- This migration is source-only in the current pass. It is not applied to
-- staging or production.

CREATE TABLE IF NOT EXISTS sage_institutional_contract_state (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          text NOT NULL,
  workspace_id    uuid NOT NULL REFERENCES sage_workspace (id) ON DELETE CASCADE,
  institution_id  text NOT NULL,
  snapshot        jsonb NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sage_institutional_contract_state_workspace_unique UNIQUE (org_id, workspace_id),
  CONSTRAINT sage_institutional_contract_state_institution_fictional CHECK (institution_id LIKE 'SYN-%')
);

CREATE INDEX IF NOT EXISTS sage_institutional_contract_state_org_idx
  ON sage_institutional_contract_state (org_id, workspace_id);

ALTER TABLE sage_institutional_contract_state ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY sage_institutional_contract_state_rls ON sage_institutional_contract_state
    USING (org_id = current_setting('app.tenant_id'))
    WITH CHECK (org_id = current_setting('app.tenant_id'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
