import {z} from 'zod'
/** Exact ordinary case-derived SQL search copy. No provider/backup/export erasure is inferred. */
export const knowledgeCopyTargetSchema=z.strictObject({
 adapter:z.literal('knowledge_base_case_search_v1'),copyId:z.uuid(),systemId:z.literal('union-eyes-postgres'),
 kind:z.literal('search'),custody:z.literal('institution'),dataClass:z.literal('case_file'),relation:z.literal('knowledge_base'),
 resourceId:z.uuid(),sourceRelation:z.enum(['claims','grievances']),sourceResourceId:z.uuid(),version:z.int().min(1),
 sourceSha256:z.string().regex(/^[a-f0-9]{64}$/),effect:z.enum(['redact_content','retain_protected']),
})
export const documentProviderCopyTargetSchema=z.strictObject({
 adapter:z.literal('azure_document_version_v1'),copyId:z.uuid(),systemId:z.literal('union-eyes-document-blob'),
 kind:z.literal('provider'),custody:z.literal('institution'),dataClass:z.literal('document'),relation:z.literal('document_versions'),
 resourceId:z.uuid(),documentId:z.uuid(),custodyReceiptId:z.uuid(),sourceSha256:z.string().regex(/^[a-f0-9]{64}$/),custodySha256:z.string().regex(/^[a-f0-9]{64}$/),
 anchorBasis:z.literal('current_document_retention'),
 effect:z.enum(['delete_owned_version','retain_protected']),
})
export const copyTargetSchema=z.discriminatedUnion('adapter',[knowledgeCopyTargetSchema,documentProviderCopyTargetSchema])
export type OwnedCopyTarget=z.infer<typeof copyTargetSchema>
export const OWNED_COPY_MARKER='[retention:search-copy-redacted:v1]'
export const OWNED_COPY_MUTABLE_COLUMNS=['title','content','summary','source_url','tags','keywords','embedding','is_active','updated_at'] as const
export const OWNED_COPY_RESIDUALS=['original case/grievance and immutable evidence','source provenance, row identity and version','audit, model/provider logs and earlier receipts','backup and point-in-time copies','previously delivered exports','unrelated knowledge rows, agreement and interview knowledge'] as const
