/** The administrator's import requests: every write is read back or answered with a receipt, and a file is read before anything is sent. */
import { ScreenFailure } from '@/lib/client/api-envelope'
import { AuthorityRequestError, authorityRequest, post } from '@/lib/governance/authority-client'
import {
  CrosswalkView, DecisionReceiptView, IMPORT_FILE_LIMIT, ImportFile, ImportItemsView, ImportResultView, ManifestView, OpenedItemView, REFUSAL_WORDS,
  RetentionView, ReversalView, type ImportDecision, type ImportFileContent, type ImportItem, type Words,
} from './import-control-contract'

const ROOT = '/api/admin/ingest'
export type Say = (en: string, fr: string) => string

/** A refusal these routes state as a code, in the reader's words; anything else is left to the screen's own wording of failures. */
export function refusalWords(problem: unknown): Words | null {
  return problem instanceof AuthorityRequestError ? REFUSAL_WORDS[problem.message] ?? null : null
}

/** One source file. Records that name no organization are this organization's; one that names another is refused here, as the route would. */
export async function readImportFile(file: Pick<File, 'size' | 'text'>, organizationId: string, say: Say): Promise<ImportFileContent> {
  if (file.size > IMPORT_FILE_LIMIT) throw new ScreenFailure(say('The file is larger than 16 MB. Split it by source records.', 'Le fichier dépasse 16 Mo. Divisez-le par fiches de la source.'))
  let raw: unknown
  try {
    raw = JSON.parse(await file.text())
  } catch {
    throw new ScreenFailure(say('This file is not valid JSON. Nothing was sent.', 'Ce fichier n’est pas un JSON valide. Rien n’a été envoyé.'))
  }
  const parsed = ImportFile.safeParse(raw)
  if (!parsed.success) throw new ScreenFailure(say('The file must hold “source_system” and 1 to 5,000 “records”, and may hold “value_mapping”. Nothing was sent.', 'Le fichier doit contenir « source_system » et de 1 à 5 000 « records », et peut contenir « value_mapping ». Rien n’a été envoyé.'))
  if (parsed.data.records.some((record) => record.organization_id !== undefined && record.organization_id !== organizationId))
    throw new ScreenFailure(say('A record belongs to another organization. Nothing was sent.', 'Une fiche appartient à une autre organisation. Rien n’a été envoyé.'))
  return { ...parsed.data, records: parsed.data.records.map((record) => ({ ...record, organization_id: organizationId })) }
}

export const declareManifest = (sourceSystem: string, caseIds: string[], expectedDocumentCount: number, signal: AbortSignal) =>
  authorityRequest(`${ROOT}/manifests`, ManifestView, signal, post({ source_system: sourceSystem, case_ids: caseIds, expected_document_count: expectedDocumentCount }))

export const declarePerson = (sourceSystem: string, externalPersonId: string, userId: string, signal: AbortSignal) =>
  authorityRequest(`${ROOT}/person-crosswalk`, CrosswalkView, signal, post({ source_system: sourceSystem, external_person_id: externalPersonId, user_id: userId }))

export const importRecords = (content: ImportFileContent, options: { dryRun: boolean; manifestId: string | null }, signal: AbortSignal) =>
  authorityRequest(ROOT, ImportResultView, signal, post({ ...content, dry_run: options.dryRun, ...(options.manifestId ? { source_manifest_id: options.manifestId } : {}) }))

export const heldItems = async (batchId: string, signal: AbortSignal): Promise<ImportItem[]> =>
  (await authorityRequest(`${ROOT}/reconciliation?batch_id=${encodeURIComponent(batchId)}`, ImportItemsView, signal)).items

export const openHeldItem = (id: string, signal: AbortSignal) => authorityRequest(`${ROOT}/reconciliation/${encodeURIComponent(id)}`, OpenedItemView, signal)

export interface DecisionInput {
  decision: ImportDecision
  reason: string
  operationId: string
  mapping?: { documentary_fields?: string[]; confidentiality?: Record<string, string>; representative_historical_only?: true }
}
export const decideHeldItem = (id: string, input: DecisionInput, signal: AbortSignal) =>
  authorityRequest(`${ROOT}/reconciliation/${encodeURIComponent(id)}`, DecisionReceiptView, signal, post({
    decision: input.decision, reason: input.reason, operation_id: input.operationId, ...(input.mapping && Object.keys(input.mapping).length ? { mapping: input.mapping } : {}),
  }))

const batch = (id: string, step: string) => `${ROOT}/batches/${encodeURIComponent(id)}/${step}`
export const replayDecided = (id: string, sourceSystem: string, signal: AbortSignal) => authorityRequest(batch(id, 'replay'), ImportResultView, signal, post({ source_system: sourceSystem }))
export const resumeBatch = (id: string, content: ImportFileContent, signal: AbortSignal) =>
  authorityRequest(batch(id, 'resume'), ImportResultView, signal, post({ source_system: content.source_system, records: content.records }))
export const reverseBatch = (id: string, reason: string, signal: AbortSignal) => authorityRequest(batch(id, 'reverse'), ReversalView, signal, post({ reason }))
export const expireSources = (id: string, signal: AbortSignal) => authorityRequest(batch(id, 'retention'), RetentionView, signal, post({}))
