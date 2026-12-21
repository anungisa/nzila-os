import {sql} from 'drizzle-orm'
import {withSystemContext} from '@/lib/db/system-transaction-scope'
import {databaseResultRows} from '@/lib/db/result-rows'
import {lockRetentionDecision,requireReadCommittedRetention} from '@/lib/retention/sql'
import {deleteExactDocumentProviderCopy} from '@/lib/retention/document-provider-storage'
/** Reuses the existing committed intake deletion_pending/retry/audit lifecycle; never cleans an accepted version. */
export async function cleanupCapturedIntakeObject(key:string){
 const matched=/^documents\/([a-f0-9-]{36})\/intake\/([a-f0-9-]{36})\/[a-f0-9]{16}$/.exec(key)
 if(!matched)throw Error('DOCUMENT_COPY_EXACT_INTAKE_CLEANUP_REQUIRED')
 await withSystemContext(async tx=>{
  await requireReadCommittedRetention(tx)
  await lockRetentionDecision(tx,matched[1])
  const [row]=databaseResultRows<{value:unknown}>(await tx.execute(sql`SELECT public.ue_document_copy_cleanup_material(${matched[1]}::uuid,${matched[2]}::uuid) AS value`))
  const result=await deleteExactDocumentProviderCopy(row?.value,{prepared:true})
  if(!['absence_verified','already_absent_after_prepared'].includes(result.state))throw Error('DOCUMENT_COPY_CLEANUP_'+result.state.toUpperCase())
 })
}
