/**
 * What the administrator's import screens read from /api/admin/ingest, and the words for its codes. No server module: the screens import it.
 */
import { z } from 'zod'

export type Words = readonly [en: string, fr: string]

export const IMPORT_DECISIONS = ['replay', 'keep_platform', 'reject'] as const
export type ImportDecision = (typeof IMPORT_DECISIONS)[number]

/** The case privacy labels an import may map a source label to (lib/ingestion/validation-pipeline.ts IMPORT_PRIVACY_LABELS). */
export const PRIVACY_LABEL_WORDS = {
  public_internal: ['Everyone in the organization', 'Toute l’organisation'],
  team_confidential: ['Representation team', 'Équipe de représentation'],
  lro_confidential: ['Labour relations officer only', 'Conseiller en relations de travail seulement'],
  privileged: ['Privileged', 'Privilégié'],
  case_restricted: ['People on the case only', 'Personnes au dossier seulement'],
  highly_sensitive: ['Highly sensitive', 'Très sensible'],
} as const satisfies Record<string, Words>

export const HOLD_WORDS: Readonly<Record<string, Words>> = {
  PERSON_UNRESOLVED: ['The person named in the source is not matched to an account', 'La personne nommée dans la source ne correspond à aucun compte'],
  PERSON_AMBIGUOUS: ['The person named in the source matches more than one account', 'La personne nommée dans la source correspond à plusieurs comptes'],
  PERSON_CONFLICT: ['The source gives two different accounts for one person', 'La source donne deux comptes différents pour une même personne'],
  NOT_A_REPRESENTATIVE: ['The representative named in the source does not represent members here', 'Le représentant nommé dans la source ne représente pas de membres ici'],
  REPRESENTATIVE_UNGOVERNED: ['The representative named in the source has no recorded appointment', 'Le représentant nommé dans la source n’a pas de nomination consignée'],
  UNSUPPORTED_FIELD: ['The source holds fields the import does not know', 'La source contient des champs que l’importation ne connaît pas'],
  UNSUPPORTED_ARTEFACT: ['The source holds a kind of history the import does not know', 'La source contient un type d’historique que l’importation ne connaît pas'],
  ARTEFACT_UNDATED: ['A historical element has no usable date', 'Un élément historique n’a pas de date utilisable'],
  CONFIDENTIALITY_UNMAPPED: ['A confidentiality label in the source has no equivalent yet', 'Une cote de confidentialité de la source n’a pas encore d’équivalent'],
  REIMPORT_CONFLICT: ['The case was changed here after it was first imported', 'Le dossier a été modifié ici après sa première importation'],
}

/** The holds a replay can settle; the same record would be held again for any other. */
export const REPLAYABLE_HOLDS: ReadonlySet<string> = new Set(['PERSON_UNRESOLVED', 'PERSON_AMBIGUOUS', 'PERSON_CONFLICT', 'NOT_A_REPRESENTATIVE', 'REPRESENTATIVE_UNGOVERNED', 'UNSUPPORTED_FIELD', 'CONFIDENTIALITY_UNMAPPED', 'REIMPORT_CONFLICT'])

export const DECISION_WORDS: Readonly<Record<ImportDecision, Words>> = {
  replay: ['Import it again from the retained source', 'L’importer de nouveau à partir de la source conservée'],
  keep_platform: ['Keep what is recorded here', 'Garder ce qui est consigné ici'],
  reject: ['Do not import it', 'Ne pas l’importer'],
}

export const ITEM_STATE_WORDS: Readonly<Record<'open' | 'decided' | 'resolved', Words>> = {
  open: ['To decide', 'À décider'],
  decided: ['Decided, waiting to be imported again', 'Décidé, en attente d’une nouvelle importation'],
  resolved: ['Settled', 'Réglé'],
}

export const OPERATION_WORDS = {
  insert: ['new cases', 'nouveaux dossiers'],
  update: ['cases updated', 'dossiers mis à jour'],
  quarantine: ['held for review', 'retenus pour examen'],
  refuse: ['refused', 'refusés'],
} as const satisfies Record<string, Words>

/** Why a trial run would refuse a record; a hold uses HOLD_WORDS. A person hold is prefixed with the role, a document refusal is followed by its identifier. */
export const PLAN_REASON_WORDS: Readonly<Record<string, Words>> = {
  ...HOLD_WORDS,
  PLATFORM_CASE_WITH_SOURCE_KEY: ['A case created here already uses this identifier', 'Un dossier créé ici utilise déjà cet identifiant'],
  CASE_CHANGED_AFTER_IMPORT: ['The case was changed here after it was imported', 'Le dossier a été modifié ici après son importation'],
  DOCUMENT_CHANGED_AFTER_IMPORT: ['A document was changed here after it was imported', 'Un document a été modifié ici après son importation'],
  DOCUMENT_DIGEST_CHANGED: ['The source now declares different content for a document', 'La source déclare maintenant un contenu différent pour un document'],
}

/** The refusals these routes state as codes. A code missing here falls back to the screen's own sentence, never to the code. */
export const REFUSAL_WORDS: Readonly<Record<string, Words>> = {
  RECONCILIATION_ALREADY_DECIDED: ['Another administrator has already decided this record. Reload the page.', 'Un autre administrateur a déjà tranché pour cette fiche. Rechargez la page.'],
  RECONCILIATION_DECISION_NOT_PERMITTED: ['This decision applies only to a case that was changed here after it was imported.', 'Cette décision ne vaut que pour un dossier modifié ici après son importation.'],
  RECONCILIATION_REPLAY_WOULD_RECUR: ['Importing this record again would hold it for the same reason. Correct the source and import it, or do not import it.', 'Une nouvelle importation retiendrait cette fiche pour le même motif. Corrigez la source et importez-la, ou ne l’importez pas.'],
  RECONCILIATION_REASON_REQUIRED: ['Give a reason of at least three characters.', 'Donnez un motif d’au moins trois caractères.'],
  RECONCILIATION_MAPPING_FIELD_NOT_HELD: ['A field was named that this record was not held for.', 'Un champ nommé ne fait pas partie du motif de retenue de cette fiche.'],
  RECONCILIATION_MAPPING_LABEL_INVALID: ['Give an equivalent for each confidentiality label.', 'Donnez un équivalent à chaque cote de confidentialité.'],
  RECONCILIATION_MAPPING_NOT_PERMITTED: ['These choices do not apply to this decision.', 'Ces choix ne s’appliquent pas à cette décision.'],
  RECONCILIATION_MAPPING_CONFLICT: ['Two decisions give the same confidentiality label different equivalents. Nothing was imported.', 'Deux décisions donnent des équivalents différents à la même cote de confidentialité. Rien n’a été importé.'],
  RECONCILIATION_NOTHING_TO_REPLAY: ['No decided record is waiting to be imported again.', 'Aucune fiche tranchée n’attend une nouvelle importation.'],
  RECONCILIATION_REPLAY_REFUSED: ['The records were refused and nothing was imported.', 'Les fiches ont été refusées et rien n’a été importé.'],
  RECONCILIATION_SOURCE_UNREADABLE: ['The retained source could not be read. Nothing was changed.', 'La source conservée n’a pas pu être lue. Rien n’a été modifié.'],
  RECONCILIATION_SOURCE_INTEGRITY: ['The retained source is not the record that was held. Nothing was changed.', 'La source conservée n’est pas la fiche retenue. Rien n’a été modifié.'],
  INGESTION_BATCH_NOT_FOUND: ['This batch keeps no record of its source, so it cannot be continued or reversed.', 'Ce lot ne garde aucune trace de sa source; il ne peut être ni poursuivi ni annulé.'],
  INGESTION_RESUME_SUBJECT_INVALID: ['Only a finished import batch can be continued.', 'Seul un lot d’importation terminé peut être poursuivi.'],
  INGESTION_RESUME_SOURCE_MISMATCH: ['The file names another source system.', 'Le fichier désigne un autre système source.'],
  INGESTION_RESUME_RECORDS_MISMATCH: ['This is not the file the batch was imported from. Use the same file, unchanged.', 'Ce n’est pas le fichier qui a servi à ce lot. Utilisez le même fichier, sans modification.'],
  INGESTION_RESUME_NOTHING_LEFT: ['Every record of this batch is already imported or held for review.', 'Toutes les fiches de ce lot sont déjà importées ou retenues pour examen.'],
  INGESTION_REVERSAL_REASON_REQUIRED: ['Give a reason of at least three characters.', 'Donnez un motif d’au moins trois caractères.'],
  INGESTION_REVERSAL_SUBJECT_INVALID: ['This batch is not finished, or is itself a reversal.', 'Ce lot n’est pas terminé ou est lui-même une annulation.'],
  INGESTION_ALREADY_REVERSED: ['This batch has already been reversed.', 'Ce lot a déjà été annulé.'],
  SOURCE_MANIFEST_DUPLICATE_CASE_ID: ['The list names a case twice.', 'La liste nomme deux fois le même dossier.'],
  SOURCE_MANIFEST_BLANK_CASE_ID: ['The list has a blank case identifier.', 'La liste contient un identifiant de dossier vide.'],
  SOURCE_MANIFEST_SOURCE_REQUIRED: ['Name the source system.', 'Nommez le système source.'],
  SOURCE_MANIFEST_DOCUMENT_COUNT_INVALID: ['The number of documents must be zero or more.', 'Le nombre de documents doit être zéro ou plus.'],
  CASE_TRANSITION_AUTHORITY_REQUIRED: ['You hold no authority to change the status of this case', 'Vous n’avez pas l’autorité de changer l’état de ce dossier'],
  PRIMARY_CASE_HANDLER_REQUIRED: ['Only the person responsible for this case may change its status', 'Seule la personne responsable de ce dossier peut en changer l’état'],
}

/** What the check after an import looks for, by the name of the check. The route's own sentence is English only. */
export const CHECK_WORDS: Readonly<Record<string, Words>> = {
  null_critical_fields: ['Cases without a required value', 'Dossiers sans une valeur obligatoire'],
  orphan_documents: ['Documents attached to no case', 'Documents rattachés à aucun dossier'],
  stuck_records: ['Records that were never settled', 'Fiches jamais réglées'],
  broken_org_reference: ['Cases outside this organization', 'Dossiers hors de cette organisation'],
  batch_not_found: ['The batch could not be found', 'Le lot est introuvable'],
  batch_count_mismatch: ['The counts of the batch do not agree', 'Les totaux du lot ne concordent pas'],
  batch_incomplete: ['Not every record was imported', 'Certaines fiches n’ont pas été importées'],
  batch_manifest_missing: ['The batch has no sealed record', 'Le lot n’a pas de registre scellé'],
  batch_manifest_unsealed: ['The record of the batch was never sealed', 'Le registre du lot n’a jamais été scellé'],
  batch_manifest_mismatch: ['The sealed record and the batch disagree', 'Le registre scellé et le lot ne concordent pas'],
  source_manifest_missing: ['What the source should hold was never declared', 'Le contenu attendu de la source n’a jamais été déclaré'],
  source_manifest_mismatch: ['The declared content is for another source', 'Le contenu déclaré vise une autre source'],
  source_manifest_missing_cases: ['Declared cases that were not imported', 'Dossiers déclarés qui n’ont pas été importés'],
  source_manifest_unexpected_cases: ['Imported cases that were not declared', 'Dossiers importés qui n’avaient pas été déclarés'],
  source_manifest_document_count: ['The number of documents differs from the declaration', 'Le nombre de documents diffère de la déclaration'],
  document_content_unverified: ['Documents whose content was never checked', 'Documents dont le contenu n’a jamais été vérifié'],
  document_content_not_admitted: ['Documents whose content has not been received and scanned', 'Documents dont le contenu n’a pas été reçu et analysé'],
  document_digest_mismatch: ['Documents that differ from what the source declared', 'Documents différents de ce que la source a déclaré'],
  document_evidence_missing: ['Documents without a record of their content', 'Documents sans trace de leur contenu'],
  records_quarantined: ['Records whose member or representative was not matched', 'Fiches dont le membre ou le représentant n’a pas été reconnu'],
  reconciliation_unresolved: ['Records held for review and not settled', 'Fiches retenues pour examen et non réglées'],
  records_unaccounted: ['Records neither imported nor held for review', 'Fiches ni importées ni retenues pour examen'],
  reversal_awaiting_case_authority: ['Cases the reversal could not withdraw', 'Dossiers que l’annulation n’a pas pu retirer'],
  reversal_history_kept: ['Restored cases that keep history the import added', 'Dossiers rétablis qui gardent l’historique ajouté par l’importation'],
  batch_outcome_digest_mismatch: ['The results changed after the batch was sealed', 'Les résultats ont changé après le scellement du lot'],
}

const State = z.enum(['open', 'decided', 'resolved'])
const Decision = z.enum(IMPORT_DECISIONS)
const Hold = z.object({ reason: z.string(), detail: z.record(z.string(), z.unknown()) })
const text = z.string().min(1)

export const ImportItemView = z.object({
  id: z.guid(), batchId: z.guid(), recordIndex: z.number().int(), externalCaseId: z.string(), reasonCode: text,
  detail: z.object({ holds: z.array(Hold).optional() }).loose(),
  state: State, decision: Decision.nullable(), decidedBy: z.string().nullable(), decidedAt: z.string().nullable(),
  receiptDigest: z.string().nullable(), replayBatchId: z.guid().nullable(), createdAt: text,
})
export type ImportItem = z.infer<typeof ImportItemView>
export const ImportItemsView = z.object({ items: z.array(ImportItemView) })
export const OpenedItemView = ImportItemView.extend({ sourcePayload: z.record(z.string(), z.unknown()).nullable(), sourceExpiredAt: z.string().nullable() })
export type OpenedItem = z.infer<typeof OpenedItemView>
export const DecisionReceiptView = z.object({ itemId: z.guid(), state: State, receiptDigest: text, replayed: z.boolean() })

export const VerificationView = z.object({
  batchId: z.string(), passed: z.boolean(),
  checks: z.array(z.object({ check: z.string(), severity: z.enum(['error', 'warning']), message: z.string(), count: z.number().int().optional() }).loose()),
}).loose()
export type ImportVerification = z.infer<typeof VerificationView>

const Issue = z.object({ index: z.number().int(), field: z.string(), severity: z.enum(['error', 'warning']), message: z.string() })
const count = z.number().int().nonnegative()
export const ImportPlanView = z.object({
  persisted: z.literal(false),
  counts: z.object({ insert: count, update: count, refuse: count, quarantine: count }),
  records: z.array(z.object({ index: z.number().int(), externalId: z.string(), operation: z.enum(['insert', 'update', 'refuse', 'quarantine']), reasons: z.array(z.string()) })),
  manifest: z.object({ manifestId: z.string().nullable(), missing: z.array(z.string()).optional(), unexpected: z.array(z.string()).optional(), refused: z.string().optional() }),
})
export const ImportResultView = z.object({
  batchId: z.string(), status: z.enum(['completed', 'partial', 'failed', 'planned']),
  validation: z.object({ valid: z.boolean(), errors: z.array(Issue), warnings: z.array(Issue), recordCount: count }),
  totalRecords: count, succeeded: count, failed: count, skipped: count,
  errors: z.array(z.object({ index: z.number().int(), externalId: z.string(), error: z.string() })),
  dryRun: z.boolean(), plan: ImportPlanView.optional(), verification: VerificationView.nullable(),
})
export type ImportResult = z.infer<typeof ImportResultView>

const caseIds = z.array(z.string())
export const ReversalView = z.object({
  batchId: z.guid(), subjectBatchId: z.guid(), withdrawn: caseIds, restored: caseIds, retained: caseIds,
  refused: z.array(z.object({ externalCaseId: z.string(), reason: z.string() })),
  documentsRetired: count, documentsRestored: count, documentsRetained: z.array(z.string()),
  historyKept: z.array(z.object({ externalCaseId: z.string(), timelineEvents: count, historicalRecords: count, documentLinks: count, documentVersions: count })),
})
export type ImportReversal = z.infer<typeof ReversalView>
export const RetentionView = z.object({ expired: count, retentionDays: z.number().int().positive() })
export const ManifestView = z.object({ manifestId: z.guid(), digest: text }).loose()
export const CrosswalkView = z.object({ declared: z.boolean() })

/** The file an import or its continuation reads: the records of one source system, as the route takes them. */
export const ImportFile = z.object({
  source_system: z.string().trim().min(1).max(100),
  records: z.array(z.record(z.string(), z.unknown())).min(1).max(5000),
  value_mapping: z.record(z.string(), z.unknown()).optional(),
}).strict()
export type ImportFileContent = z.infer<typeof ImportFile>
/** What the import route reads at most (app/api/admin/ingest/route.ts). */
export const IMPORT_FILE_LIMIT = 16 * 1024 * 1024
