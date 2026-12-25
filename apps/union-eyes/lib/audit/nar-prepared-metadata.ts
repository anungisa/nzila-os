/** Non-secret custody observations. Called only after canonical proof:inspect admission has committed. */
import { preparedNarSettlementEnabled } from './decision-proof-registry-mode'

export type PreparedNarMetadata = {
  state: 'disabled' | 'absent' | 'prepared' | 'stored' | 'settled' | 'unavailable'
  providerVerification: 'not_checked'
  ledgerOrphanPossible: boolean
  originalSigningIdentity?: { vaultOrigin: string; providerVersion: string }
  receiptSigningIdentity?: { vaultOrigin: string; providerVersion: string }
  preparedIntentSha256?: string
}
export async function readPreparedNarMetadata(organizationId: string, decisionId: string): Promise<PreparedNarMetadata> {
  const result = (state: PreparedNarMetadata['state']): PreparedNarMetadata => ({state, providerVerification:'not_checked',
    ledgerOrphanPossible:state==='prepared'||state==='stored'})
  try {
    if(!preparedNarSettlementEnabled())return result('disabled')
    // Platform custody is a distinct connection and authority boundary; never co-transactional with canonical UE.
    const [{platformDb},{sql}]=await Promise.all([import('@nzila/db/platform'),import('drizzle-orm')])
    const rows=await platformDb.execute(sql`SELECT status,original->'seal'->'identity' AS original_identity,
      final->'seal'->'identity' AS receipt_identity,intent_sha256 FROM public.audit_nar_prepared_settlements
      WHERE organization_id=${organizationId} AND decision_id=${decisionId}`)
    const row=(Array.isArray(rows)?rows:(rows as unknown as {rows:unknown[]}).rows)[0] as {status?:string;original_identity?:unknown;receipt_identity?:unknown;intent_sha256?:string}|undefined
    if(!row)return result('absent')
    const identity=(value:unknown)=>{
      const v=value as {vaultOrigin?:unknown;providerVersion?:unknown}|null
      return v&&typeof v.vaultOrigin==='string'&&/^https:\/\/[a-z0-9-]+\.vault\.azure\.net$/.test(v.vaultOrigin)&&
        typeof v.providerVersion==='string'&&/^[a-f0-9]{32}$/.test(v.providerVersion)?{vaultOrigin:v.vaultOrigin,providerVersion:v.providerVersion}:undefined
    }
    return {...result(row.status==='prepared'||row.status==='stored'||row.status==='settled'?row.status:'unavailable'),
      originalSigningIdentity:identity(row.original_identity),receiptSigningIdentity:identity(row.receipt_identity),
      preparedIntentSha256:typeof row.intent_sha256==='string'&&/^[a-f0-9]{64}$/.test(row.intent_sha256)?row.intent_sha256:undefined}
  } catch { return result('unavailable') }
}
