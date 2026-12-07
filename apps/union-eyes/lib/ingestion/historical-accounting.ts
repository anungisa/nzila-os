/**
 * Historical import accounting (MIG-04, MIG-11, MIG-12, INT-14; platform 0124).
 *
 * Every element of a source record has an accountable disposition before anything of the record is written:
 *   canonical                 the fields the import contract names, written to the case, its timeline and its documents;
 *   governed transformation   a source confidentiality label, applied only through the operator's explicit mapping to a
 *                             platform privacy label, with the source label kept beside it;
 *   documentary history       historical deadlines, decisions, consents, signatures and authority instruments, and source
 *                             fields a reviewer accepted as documentary: kept immutably as history, dated by the source;
 *   reconciliation            anything else (an unknown field or artefact family, an undated artefact, an unmapped label):
 *                             the record is held, with its source retained, for a reviewer's decision.
 * Nothing is defaulted or inferred: a historical element without its own date is not given one, and an unmapped label is
 * not downgraded. A historical deadline never becomes an enforceable deadline, a historical consent never a current consent,
 * a historical signature never a verified signature and a historical instrument never present authority: they are written
 * only to ue_ingestion_historical_artefacts, which no deadline, consent, signature or authority reader consults.
 */
import { createHash } from 'crypto';
import {
  canonicalImportJson,
  unsupportedRecordElements,
  IMPORT_PRIVACY_LABELS,
  type ImportPrivacyLabel,
  type ImportValueMapping,
  type IngestionGrievanceRecord,
} from './validation-pipeline';

export type HistoricalFamily = 'deadline' | 'decision' | 'consent' | 'signature' | 'authority_instrument';
export type ReconciliationReason =
  | 'PERSON_UNRESOLVED' | 'PERSON_AMBIGUOUS' | 'PERSON_CONFLICT' | 'NOT_A_REPRESENTATIVE' | 'REPRESENTATIVE_UNGOVERNED'
  | 'UNSUPPORTED_FIELD' | 'UNSUPPORTED_ARTEFACT' | 'ARTEFACT_UNDATED' | 'CONFIDENTIALITY_UNMAPPED' | 'REIMPORT_CONFLICT';

export interface HistoricalArtefact {
  family: HistoricalFamily | 'confidentiality_label' | 'source_field';
  classification: 'documentary' | 'governed_transformation';
  value: Record<string, unknown>;
  digest: string;
  occurredAt: string | null;
}

export interface RecordAccounting {
  holds: Array<{ reason: ReconciliationReason; detail: Record<string, unknown> }>;
  artefacts: HistoricalArtefact[];
  /** The case's mapped privacy label, or null when the source gave none. */
  caseLabel: ImportPrivacyLabel | null;
  /** The mapped privacy label of each document that carried a source label, by its index in the record. */
  documentLabels: Map<number, ImportPrivacyLabel>;
}

const FAMILIES: Record<string, { family: HistoricalFamily; dateField: string }> = {
  deadlines: { family: 'deadline', dateField: 'due_at' },
  decisions: { family: 'decision', dateField: 'decided_at' },
  consents: { family: 'consent', dateField: 'given_at' },
  signatures: { family: 'signature', dateField: 'signed_at' },
  authority_instruments: { family: 'authority_instrument', dateField: 'effective_at' },
};

/** Labels considered confidential within the union: a case so labelled is restricted (grievances.is_confidential). */
const CONFIDENTIAL_CASE_LABELS: ReadonlySet<ImportPrivacyLabel> = new Set(['lro_confidential', 'privileged', 'case_restricted', 'highly_sensitive']);

export function isConfidentialCaseLabel(label: ImportPrivacyLabel | null): boolean {
  return label !== null && CONFIDENTIAL_CASE_LABELS.has(label);
}

export function elementDigest(value: unknown): string {
  return createHash('sha256').update(canonicalImportJson(value)).digest('hex');
}

function sourceDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function artefact(family: HistoricalArtefact['family'], value: Record<string, unknown>, occurredAt: string | null): HistoricalArtefact {
  return {
    family,
    classification: family === 'confidentiality_label' ? 'governed_transformation' : 'documentary',
    value,
    digest: elementDigest({ family, value }),
    occurredAt,
  };
}

function mapLabel(raw: string, mapping: ImportValueMapping | undefined): ImportPrivacyLabel | null {
  const mapped = mapping?.confidentiality?.[raw.trim()];
  return mapped && (IMPORT_PRIVACY_LABELS as readonly string[]).includes(mapped) ? mapped : null;
}

/** Accounts for every element of one record. Pure: reads nothing and writes nothing. */
export function accountRecord(record: IngestionGrievanceRecord, mapping: ImportValueMapping | undefined): RecordAccounting {
  const holds: RecordAccounting['holds'] = [];
  const artefacts: HistoricalArtefact[] = [];
  const raw = record as unknown as Record<string, unknown>;

  const accepted = new Set(mapping?.documentaryFields ?? []);
  const unsupported = unsupportedRecordElements(record);
  const unaccepted = unsupported.filter((path) => !accepted.has(path));
  if (unaccepted.length) holds.push({ reason: 'UNSUPPORTED_FIELD', detail: { fields: unaccepted } });
  for (const path of unsupported.filter((p) => accepted.has(p) && !p.includes('['))) {
    artefacts.push(artefact('source_field', { field: path, value: raw[path] ?? null }, null));
  }
  // Accepted nested fields stay in their timeline entry or document's source value, kept whole in the record's provenance fingerprint.
  for (const path of unsupported.filter((p) => accepted.has(p) && p.includes('['))) {
    const [, collection, index, key] = /^(timeline|documents)\[(\d+)\]\.(.+)$/.exec(path) ?? [];
    const entry = (record[collection as 'timeline' | 'documents'] as Array<Record<string, unknown>> | undefined)?.[Number(index)];
    artefacts.push(artefact('source_field', { field: path, value: entry?.[key] ?? null }, null));
  }

  const historical = record.historical as unknown;
  if (historical !== undefined) {
    if (!historical || typeof historical !== 'object' || Array.isArray(historical)) {
      holds.push({ reason: 'UNSUPPORTED_ARTEFACT', detail: { families: ['historical'] } });
    } else {
      const entries = Object.entries(historical as Record<string, unknown>);
      const unknownFamilies = entries.filter(([key, value]) => !FAMILIES[key] || !Array.isArray(value)).map(([key]) => key);
      if (unknownFamilies.length) holds.push({ reason: 'UNSUPPORTED_ARTEFACT', detail: { families: unknownFamilies.sort() } });
      const undated: string[] = [];
      for (const [key, value] of entries) {
        const spec = FAMILIES[key];
        if (!spec || !Array.isArray(value)) continue;
        value.forEach((element, index) => {
          if (!element || typeof element !== 'object' || Array.isArray(element)) { undated.push(`${key}[${index}]`); return; }
          const occurredAt = sourceDate((element as Record<string, unknown>)[spec.dateField]);
          if (!occurredAt) { undated.push(`${key}[${index}]`); return; }
          artefacts.push(artefact(spec.family, element as Record<string, unknown>, occurredAt));
        });
      }
      if (undated.length) holds.push({ reason: 'ARTEFACT_UNDATED', detail: { elements: undated } });
    }
  }

  let caseLabel: ImportPrivacyLabel | null = null;
  const unmapped: string[] = [];
  if (record.confidentiality_label !== undefined) {
    caseLabel = mapLabel(String(record.confidentiality_label), mapping);
    if (!caseLabel) unmapped.push(String(record.confidentiality_label));
    else artefacts.push(artefact('confidentiality_label', { element: 'case', source: record.confidentiality_label, mapped: caseLabel }, null));
  }
  const documentLabels = new Map<number, ImportPrivacyLabel>();
  (record.documents ?? []).forEach((doc, index) => {
    if (doc?.confidentiality_label === undefined) return;
    const mapped = mapLabel(String(doc.confidentiality_label), mapping);
    if (!mapped) { unmapped.push(String(doc.confidentiality_label)); return; }
    documentLabels.set(index, mapped);
    artefacts.push(artefact('confidentiality_label', { element: `documents[${index}]`, source: doc.confidentiality_label, mapped }, null));
  });
  if (unmapped.length) holds.push({ reason: 'CONFIDENTIALITY_UNMAPPED', detail: { labels: [...new Set(unmapped)].sort() } });

  return { holds, artefacts, caseLabel, documentLabels };
}
