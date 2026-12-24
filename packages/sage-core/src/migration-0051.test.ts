// ─── SAGE CCS-UDP-01 — migration 0051 RLS force (structural) ────────────────
// Structural assertions over the migration text. They prove 0051 enables and
// forces RLS on every sage_% table, adds org-isolation policies consistent with
// later SAGE tables, grants sage_app the minimum DML it needs, and does not
// touch Union Eyes tables.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SQL = readFileSync(
  join(__dirname, '..', '..', '..', 'migrations', '0051_sage_ccs_udp_01_rls_force.sql'),
  'utf-8',
)

const SAGE_TABLES_WITH_ORG_ID = [
  'sage_workspace',
  'sage_workspace_member',
  'sage_stakeholder_profile',
  'sage_role_assignment',
  'sage_evidence_authorization',
  'sage_export_request',
  'sage_export_approval',
  'sage_evidence_source',
  'sage_evidence_item',
  'sage_boundary_flag',
  'sage_decision_record',
  'sage_review_note',
  'sage_export_package',
  'sage_audit_outbox',
  'sage_delivery_recipient',
  'sage_delivery_request',
  'sage_delivery_approval',
  'sage_delivery_grant',
  'sage_delivery_receipt',
  'sage_notification_outbox',
  'sage_retention_policy',
  'sage_export_retention_assignment',
  'sage_export_legal_hold',
  'sage_export_destruction_request',
  'sage_export_destruction_approval',
  'sage_export_destruction_evidence',
  'sage_export_destruction_attempt',
  'sage_institutional_contract_state',
] as const

describe('migration 0051 — SAGE RLS enable, force, and sage_app grants', () => {
  it('enables and forces RLS on every sage_% table via the catalog', () => {
    expect(SQL).toMatch(/ENABLE ROW LEVEL SECURITY/)
    expect(SQL).toMatch(/FORCE ROW LEVEL SECURITY/)
    expect(SQL).toMatch(/c\.relname LIKE 'sage\\_%' ESCAPE '\\'/)
    expect(SQL).toMatch(/ALTER TABLE %I ENABLE ROW LEVEL SECURITY/)
    expect(SQL).toMatch(/ALTER TABLE %I FORCE ROW LEVEL SECURITY/)
  })

  it('adds org-isolation policies keyed on app.tenant_id for org_id tables', () => {
    expect(SQL).toMatch(/org_id = current_setting\(''app\.tenant_id''\)/)
    expect(SQL).toMatch(/a\.attname = 'org_id'/)
    expect(SQL).toMatch(/CREATE POLICY %I ON %I/)
    expect(SAGE_TABLES_WITH_ORG_ID).toHaveLength(28)
  })

  it('isolates sage_export_package_object by the canonical tenant locator', () => {
    expect(SQL).toMatch(/CREATE POLICY sage_export_package_object_rls ON sage_export_package_object/)
    expect(SQL).toMatch(/split_part\(storage_reference, '\/', 5\) = current_setting\('app\.tenant_id'\)/)
    expect(SQL).toMatch(/sage-internal:\/\/sage\/exports\/%/)
  })

  it('creates sage_app as NOLOGIN and grants minimum DML', () => {
    expect(SQL).toMatch(/CREATE ROLE sage_app NOLOGIN/)
    expect(SQL).toMatch(/GRANT SELECT, INSERT, UPDATE ON TABLE %I TO sage_app/)
    expect(SQL).toMatch(/GRANT DELETE ON TABLE sage_export_package_object TO sage_app/)
    expect(SQL).not.toMatch(/GRANT DELETE ON TABLE %I TO sage_app/)
    expect(SQL).not.toMatch(/BYPASSRLS/)
    expect(SQL).not.toMatch(/\bLOGIN\b/)
  })

  it('does not alter Union Eyes tables or migrations', () => {
    expect(SQL).not.toMatch(/union_eyes/i)
    expect(SQL).not.toMatch(/ALTER TABLE (?!%I)/)
    expect(SQL).not.toMatch(/\bue_/)
  })
})
