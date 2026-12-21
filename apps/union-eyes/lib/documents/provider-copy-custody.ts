import {sql} from 'drizzle-orm'
import type {RLSTx} from '@/lib/db/with-rls-context'
import {databaseResultRows} from '@/lib/db/result-rows'
import {persistAtomicAudit} from '@/lib/audit/atomic-audit'
import {documentProviderReceiptSchema,assertIntakeProviderOwnership,assertConfiguredDocumentProvider} from './provider-copy-contract'
export {assertConfiguredDocumentProvider} from './provider-copy-contract'
/** Metadata-only plan authoring input. Missing historical custody stays explicitly unbound; this grants no disposal. */
export async function previewDocumentProviderCopyIn(tx:RLSTx,organizationId:string,versionId:string){
 const [row]=databaseResultRows<{value:unknown}>(await tx.execute(sql`SELECT public.ue_document_copy_preview(${organizationId}::uuid,${versionId}::uuid) AS value`))
 if(!row?.value)throw Error('DOCUMENT_COPY_PREVIEW_UNAVAILABLE')
 return row.value
}
/** Appends only a positively read-back NEW create-only upload, within the original principal's canonical audit transaction. */
export async function recordNewDocumentProviderCustodyIn(tx:RLSTx,source:{organizationId:string;userId:string;intakeId:string;storageKey:string;contentHash:string;sizeBytes:number},value:unknown){
 const receipt=documentProviderReceiptSchema.parse(value)
 assertConfiguredDocumentProvider(receipt);assertIntakeProviderOwnership(receipt,source)
 const [row]=databaseResultRows<{value:{id:string;intakeId:string;contentHash:string;custodySha256:string}}>(await tx.execute(sql`
  SELECT public.ue_document_copy_record(${source.intakeId}::uuid,${JSON.stringify(receipt)}::jsonb) AS value`))
 if(!row?.value?.id||row.value.intakeId!==source.intakeId||row.value.contentHash!==source.contentHash||!/^[a-f0-9]{64}$/.test(row.value.custodySha256))
  throw Error('DOCUMENT_PROVIDER_CUSTODY_READBACK_REQUIRED')
 await persistAtomicAudit(tx,{organizationId:source.organizationId,userId:source.userId,action:'document.copy.custody.recorded',resourceType:'document_intakes',resourceId:source.intakeId,
  details:{custodyId:row.value.id,contentHash:source.contentHash,custodySha256:row.value.custodySha256}})
 return row.value
}
