-- Migration 0051: SAGE CCS-UDP-01 — close the sage_% RLS gap
--
-- Serialized after SAGE 0050. This file is SAGE-owned. It does not alter Union
-- Eyes tables or migrations.
--
-- Finding after applying 0032–0044 and 0050 to dedicated SAGE staging:
--   * 29 sage_% tables exist;
--   * RLS is enabled only on notification-outbox, records-lifecycle,
--     destruction-attempt, and institutional-contract tables;
--   * FORCE ROW LEVEL SECURITY is off, so the table owner bypasses RLS;
--   * sage_app exists as NOLOGIN and needs the minimum DML grants.
--
-- This migration:
--   1. ENABLE ROW LEVEL SECURITY on every remaining sage_% table;
--   2. FORCE ROW LEVEL SECURITY on every sage_% table so owners cannot bypass;
--   3. add org-isolation policies matching later SAGE tables
--      (`org_id = current_setting('app.tenant_id')`);
--   4. GRANT the minimum privileges the non-owner sage_app role needs.
--
-- sage_export_package_object has no org_id. Isolation uses the canonical
-- locator `sage-internal://sage/exports/{orgId}/...` because package bytes are
-- inserted before the package row in the same statement.
--
-- Platform-admin SAGE SQL currently scopes queries by org_id predicates and
-- does not set app.tenant_id. After this migration is applied, owner and
-- sage_app sessions must bind app.tenant_id or RLS returns no rows.
--
-- This migration is source-only in the current pass. It is not applied to
-- staging or production.

-- Non-owner application role. Staging already created sage_app NOLOGIN.
DO $$ BEGIN
  CREATE ROLE sage_app NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

GRANT USAGE ON SCHEMA public TO sage_app;

-- Enable + force RLS on every SAGE table. Catalog-driven so a remaining
-- sage_% table cannot be missed. Union Eyes tables are not named sage_%.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND c.relname LIKE 'sage\_%' ESCAPE '\'
     ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.relname);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', r.relname);
  END LOOP;
END $$;

-- Org-isolation policies for every sage_% table that carries org_id.
-- Existing later-SAGE policies keep the same name and predicate; duplicates
-- are ignored so 0040/0043/0044/0050 remain the original policy source.
DO $$
DECLARE
  r record;
  policy_name text;
BEGIN
  FOR r IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND c.relname LIKE 'sage\_%' ESCAPE '\'
       AND a.attname = 'org_id'
       AND a.attnum > 0
       AND NOT a.attisdropped
     ORDER BY c.relname
  LOOP
    policy_name := r.relname || '_rls';
    BEGIN
      EXECUTE format(
        'CREATE POLICY %I ON %I USING (org_id = current_setting(''app.tenant_id'')) WITH CHECK (org_id = current_setting(''app.tenant_id''))',
        policy_name,
        r.relname
      );
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END LOOP;
END $$;

-- Package bytes have no org_id. Bind isolation to the tenant segment of the
-- canonical private locator so INSERT can precede the package row.
DO $$ BEGIN
  CREATE POLICY sage_export_package_object_rls ON sage_export_package_object
    USING (
      split_part(storage_reference, '/', 5) = current_setting('app.tenant_id')
      AND storage_reference LIKE 'sage-internal://sage/exports/%'
    )
    WITH CHECK (
      split_part(storage_reference, '/', 5) = current_setting('app.tenant_id')
      AND storage_reference LIKE 'sage-internal://sage/exports/%'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Minimum DML for the non-owner app role. DELETE is granted only on package
-- bytes, which the destruction path removes after verified storage deletion.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND c.relname LIKE 'sage\_%' ESCAPE '\'
     ORDER BY c.relname
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE %I TO sage_app', r.relname);
  END LOOP;
END $$;

GRANT DELETE ON TABLE sage_export_package_object TO sage_app;

-- Trigger functions invoked by SAGE DML.
GRANT EXECUTE ON FUNCTION assert_immutable_except() TO sage_app;
GRANT EXECUTE ON FUNCTION sage_reject_row_update() TO sage_app;
GRANT EXECUTE ON FUNCTION sage_retention_policy_guard() TO sage_app;
GRANT EXECUTE ON FUNCTION sage_export_legal_hold_guard() TO sage_app;
GRANT EXECUTE ON FUNCTION sage_export_package_tombstone_guard() TO sage_app;
GRANT EXECUTE ON FUNCTION sage_export_destruction_attempt_guard() TO sage_app;
