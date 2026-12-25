import { z } from 'zod'
const sha = z.string().regex(/^[a-f0-9]{64}$/)
/** Server-recorded source admission provenance. This is a stored record shape, not an upload or client assertion. */
export const AgreementSourceRecordSchema = z
  .object({
    documentId: z.string().uuid(),
    versionId: z.string().uuid(),
    versionNo: z.number().int().positive(),
    intakeId: z.string().uuid(),
    contentHash: sha,
    storageKeyDigest: sha,
    sizeBytes: z.number().int().positive(),
    mimeType: z.string().min(1),
    scan: z
      .object({
        status: z.literal('clean'),
        engine: z.literal('clamav'),
        scannedAt: z.string().datetime({ offset: true }),
      })
      .strict(),
    attachedBy: z.string().min(1),
    attachedAt: z.string().datetime({ offset: true }),
  })
  .strict()
export type AgreementSourceRecord = z.infer<typeof AgreementSourceRecordSchema>

/**
 * An extraction-versus-rendering discrepancy of an admitted source (UEQ-SRC-01): text extracted from the source differs from
 * what the document renders (a table, a footnote, a French passage). While one is open, no rule may be drafted, reviewed or
 * adopted against this agreement edition (lib/procedural-rules/agreement-edition.ts refuses the edition capture). A source
 * administrator records it; a different administrator resolves it. Both are versioned writes with a same-transaction audit.
 */
export const SourceDiscrepancySchema = z.object({
  state: z.enum(['open', 'resolved']),
  description: z.string().trim().min(3).max(2000),
  recordedBy: z.string().min(1),
  recordedAt: z.string(),
  resolution: z.string().trim().min(3).max(2000).nullable(),
  resolvedBy: z.string().min(1).nullable(),
  resolvedAt: z.string().nullable(),
}).strict()
export type SourceDiscrepancy = z.infer<typeof SourceDiscrepancySchema>
export const SourceDiscrepancyActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('record_discrepancy'), expectedCbaVersion: z.number().int().positive(), description: z.string().trim().min(3).max(2000) }).strict(),
  z.object({ action: z.literal('resolve_discrepancy'), expectedCbaVersion: z.number().int().positive(), resolution: z.string().trim().min(3).max(2000) }).strict(),
])
export type SourceDiscrepancyAction = z.infer<typeof SourceDiscrepancyActionSchema>

/** The actual read/write API views, shared with the client that verifies them. */
const AgreementVersionSchema = z.object({
  agreementId: z.string().uuid(),
  agreementVersion: z.number().int().positive(),
}).strict()
/** The discrepancy is part of every read: an open one stops rule encoding, so a reader is never left to assume there is none. */
export const AgreementSourceViewSchema = AgreementVersionSchema.extend({
  source: AgreementSourceRecordSchema.nullable(),
  discrepancy: SourceDiscrepancySchema.nullable(),
})
export type AgreementSourceView = z.infer<typeof AgreementSourceViewSchema>
export const AgreementSourceWriteViewSchema = AgreementVersionSchema.extend({
  source: AgreementSourceRecordSchema,
  replay: z.boolean(),
})
export type AgreementSourceWriteView = z.infer<typeof AgreementSourceWriteViewSchema>
export const SourceDiscrepancyWriteViewSchema = AgreementVersionSchema.extend({ discrepancy: SourceDiscrepancySchema })

/** Only persisted version identities needed to select the uploaded agreement bytes. */
export const AgreementDocumentVersionsSchema = z.object({
  versions: z.array(
    z.object({
      id: z.string().uuid(),
      versionNo: z.number().int().positive(),
    }),
  ),
})
