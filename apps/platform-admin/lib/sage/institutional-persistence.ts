/**
 * Platform Admin — SAGE institutional contract persistence (server-only)
 *
 * Loads and saves the K1–K8 snapshot for one org-scoped workspace. SQL is used
 * when the platform client and migration 0050 table are available. Tests and
 * local processes without that table keep an in-memory snapshot so operator
 * surfaces remain exercisable. Cross-org reads never return another tenant's
 * snapshot because every query is keyed by org_id + workspace_id.
 */
import 'server-only'
import type { SageInstitutionalContractSnapshot } from '@nzila/sage-core'
import { createSagePlatformSqlClient } from './sql-adapter'

const memory = new Map<string, SageInstitutionalContractSnapshot>()

function memoryKey(orgId: string, workspaceId: string): string {
  return `${orgId}:${workspaceId}`
}

export function resetSageInstitutionalMemoryForTests(): void {
  memory.clear()
}

export async function loadInstitutionalSnapshot(
  orgId: string,
  workspaceId: string,
): Promise<SageInstitutionalContractSnapshot | null> {
  try {
    const sql = createSagePlatformSqlClient()
    const result = await sql.query<{ snapshot: SageInstitutionalContractSnapshot }>(
      `SELECT snapshot
         FROM sage_institutional_contract_state
        WHERE org_id = $1 AND workspace_id = $2
        LIMIT 1`,
      [orgId, workspaceId],
    )
    return result.rows[0]?.snapshot ?? memory.get(memoryKey(orgId, workspaceId)) ?? null
  } catch {
    return memory.get(memoryKey(orgId, workspaceId)) ?? null
  }
}

export async function saveInstitutionalSnapshot(
  orgId: string,
  workspaceId: string,
  institutionId: string,
  snapshot: SageInstitutionalContractSnapshot,
): Promise<void> {
  memory.set(memoryKey(orgId, workspaceId), snapshot)
  try {
    const sql = createSagePlatformSqlClient()
    await sql.query(
      `INSERT INTO sage_institutional_contract_state (org_id, workspace_id, institution_id, snapshot, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, now())
       ON CONFLICT (org_id, workspace_id)
       DO UPDATE SET snapshot = EXCLUDED.snapshot, institution_id = EXCLUDED.institution_id, updated_at = now()`,
      [orgId, workspaceId, institutionId, JSON.stringify(snapshot)],
    )
  } catch {
    // Memory remains the local fallback until migration 0050 is applied.
  }
}
