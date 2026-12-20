/**
 * CE-03/04 structural replay, not institutional authority.
 * A checkpoint must come from an independently trusted, scoped store in a
 * future runtime integration. Neither a hash nor a supplied reference proves
 * identity, consent, evidence authenticity, legal authority or publication rights.
 */
import { createHash } from 'node:crypto';

export const DECISION_LINEAGE_VERSION = '1.0.0';

export interface DecisionSubject {
  readonly institutionId: string;
  readonly assessmentId: string;
  readonly candidateHash: string;
  readonly evidenceBundleHash: string;
}

export type InstitutionalDecision = 'adopted' | 'declined' | 'deferred' | 'disputed' | 'withdrawn' | 'superseded';
export type DecisionState = 'draft' | InstitutionalDecision;

export interface DecisionEvent {
  readonly subjectHash: string;
  readonly sequence: number;
  readonly previousHash: string | null;
  readonly decision: InstitutionalDecision;
  readonly recordedAt: string;
  readonly authorityRef: string;
  readonly consentRef: string;
  readonly decisionRef: string;
  readonly rationaleRef: string;
  readonly instrumentRef: string;
  readonly replacementCandidateHash: string | null;
}

export interface DecisionCheckpoint {
  readonly count: number;
  readonly headHash: string | null;
}

export type LineageFailure =
  | 'invalid_subject' | 'invalid_checkpoint' | 'invalid_clock'
  | 'invalid_event' | 'subject_mismatch' | 'broken_chain'
  | 'invalid_transition' | 'invalid_time' | 'duplicate_decision'
  | 'invalid_successor' | 'checkpoint_mismatch';

export type LineageInspection =
  | { readonly status: 'invalid'; readonly reason: LineageFailure; readonly publicationAuthorized: false }
  | { readonly status: 'structurally_consistent'; readonly state: DecisionState;
      readonly count: number; readonly headHash: string | null; readonly publicationAuthorized: false };

const TRANSITIONS: Readonly<Record<DecisionState, readonly InstitutionalDecision[]>> = {
  draft: ['adopted', 'declined', 'deferred', 'withdrawn'],
  deferred: ['adopted', 'declined', 'withdrawn'],
  adopted: ['disputed', 'withdrawn', 'superseded'],
  disputed: ['adopted', 'declined', 'withdrawn', 'superseded'],
  declined: [], withdrawn: [], superseded: [],
};

const SUBJECT_KEYS = ['institutionId', 'assessmentId', 'candidateHash', 'evidenceBundleHash'];
const EVENT_KEYS = ['subjectHash', 'sequence', 'previousHash', 'decision', 'recordedAt',
  'authorityRef', 'consentRef', 'decisionRef', 'rationaleRef', 'instrumentRef', 'replacementCandidateHash'];
const CHECKPOINT_KEYS = ['count', 'headHash'];

function hasExactKeys(value: unknown, keys: readonly string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function isRef(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}

function utcMillis(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value ? millis : null;
}

function hashTuple(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** Versioned fixed-field encodings; no caller-controlled object key ordering. */
export function hashDecisionSubject(subject: DecisionSubject): string {
  return hashTuple([DECISION_LINEAGE_VERSION, 'subject', subject.institutionId,
    subject.assessmentId, subject.candidateHash, subject.evidenceBundleHash]);
}

export function hashDecisionEvent(event: DecisionEvent): string {
  return hashTuple([DECISION_LINEAGE_VERSION, 'event', event.subjectHash, event.sequence,
    event.previousHash, event.decision, event.recordedAt, event.authorityRef, event.consentRef,
    event.decisionRef, event.rationaleRef, event.instrumentRef, event.replacementCandidateHash]);
}

function invalid(reason: LineageFailure): LineageInspection {
  return Object.freeze({ status: 'invalid', reason, publicationAuthorized: false });
}

/** Pure structural inspection. Never use the result as an authorization decision. */
export function inspectDecisionLineage(
  subject: DecisionSubject,
  events: readonly DecisionEvent[],
  expected: DecisionCheckpoint,
  asOf: string,
): LineageInspection {
  if (!hasExactKeys(subject, SUBJECT_KEYS) || !isRef(subject.institutionId) ||
      !isRef(subject.assessmentId) || !isHash(subject.candidateHash) ||
      !isHash(subject.evidenceBundleHash)) return invalid('invalid_subject');

  if (!hasExactKeys(expected, CHECKPOINT_KEYS) || !Number.isSafeInteger(expected.count) ||
      expected.count < 0 || (expected.count === 0 ? expected.headHash !== null : !isHash(expected.headHash))) {
    return invalid('invalid_checkpoint');
  }
  const cutoff = utcMillis(asOf);
  if (cutoff === null) return invalid('invalid_clock');
  if (!Array.isArray(events)) return invalid('invalid_event');
  if (events.length !== expected.count) return invalid('checkpoint_mismatch');

  const subjectHash = hashDecisionSubject(subject);
  const decisions = new Set<string>();
  let state: DecisionState = 'draft';
  let headHash: string | null = null;
  let previousTime = -Infinity;

  for (let index = 0; index < events.length; index++) {
    const event: DecisionEvent = events[index]!;
    if (!hasExactKeys(event, EVENT_KEYS) || !isHash(event.subjectHash) ||
        ![event.authorityRef, event.consentRef, event.decisionRef, event.rationaleRef, event.instrumentRef].every(isRef)) {
      return invalid('invalid_event');
    }
    if (event.subjectHash !== subjectHash) return invalid('subject_mismatch');
    if (event.sequence !== index + 1 || event.previousHash !== headHash) return invalid('broken_chain');
    if (!TRANSITIONS[state].includes(event.decision)) return invalid('invalid_transition');
    if (decisions.has(event.decisionRef)) return invalid('duplicate_decision');
    const time = utcMillis(event.recordedAt);
    if (time === null || time < previousTime || time > cutoff) return invalid('invalid_time');
    if (event.decision === 'superseded') {
      if (!isHash(event.replacementCandidateHash) || event.replacementCandidateHash === subject.candidateHash) {
        return invalid('invalid_successor');
      }
    } else if (event.replacementCandidateHash !== null) return invalid('invalid_successor');

    decisions.add(event.decisionRef);
    headHash = hashDecisionEvent(event);
    previousTime = time;
    state = event.decision;
  }

  if (headHash !== expected.headHash) return invalid('checkpoint_mismatch');
  return Object.freeze({ status: 'structurally_consistent', state, count: events.length,
    headHash, publicationAuthorized: false });
}

export type DecisionSourceKind = 'evidence_bundle' | 'authority' | 'consent' | 'decision' | 'rationale' | 'instrument';
export type SourceAvailability = 'available' | 'missing' | 'inaccessible' | 'contested' | 'revoked';

export interface DecisionSourceStatus {
  readonly subjectHash: string;
  readonly kind: DecisionSourceKind;
  readonly ref: string;
  readonly availability: SourceAvailability;
}

export interface ReconstructionGap {
  readonly kind: DecisionSourceKind;
  readonly ref: string;
  readonly availability: Exclude<SourceAvailability, 'available'>;
}

export type ReconstructionCoverage =
  | { readonly status: 'invalid'; readonly reason: 'invalid_lineage' | 'invalid_inventory';
      readonly reconstructionVerified: false; readonly publicationAuthorized: false }
  | { readonly status: 'no_decisions' | 'references_available' | 'reference_gaps';
      readonly gaps: readonly ReconstructionGap[];
      readonly reconstructionVerified: false; readonly publicationAuthorized: false };

const SOURCE_KEYS = ['subjectHash', 'kind', 'ref', 'availability'];
const AVAILABILITY: readonly SourceAvailability[] = ['available', 'missing', 'inaccessible', 'contested', 'revoked'];

/**
 * Reports supplied reference availability, not the accuracy or sufficiency of
 * source content. No source fetch, disclosure, authorization or legal opinion.
 * A future trusted resolver must independently establish all inventory states.
 */
export function inspectReconstructionCoverage(
  subject: DecisionSubject,
  events: readonly DecisionEvent[],
  expected: DecisionCheckpoint,
  asOf: string,
  inventory: readonly DecisionSourceStatus[],
): ReconstructionCoverage {
  const refuse = (reason: 'invalid_lineage' | 'invalid_inventory'): ReconstructionCoverage =>
    Object.freeze({ status: 'invalid', reason, reconstructionVerified: false, publicationAuthorized: false });

  if (inspectDecisionLineage(subject, events, expected, asOf).status === 'invalid') {
    return refuse('invalid_lineage');
  }
  if (!Array.isArray(inventory)) return refuse('invalid_inventory');

  const subjectHash = hashDecisionSubject(subject);
  const required = new Map<string, { kind: DecisionSourceKind; ref: string }>();
  const keyFor = (kind: DecisionSourceKind, ref: string) => JSON.stringify([kind, ref]);
  const requireSource = (kind: DecisionSourceKind, ref: string) => {
    required.set(keyFor(kind, ref), { kind, ref });
  };

  if (events.length > 0) requireSource('evidence_bundle', subject.evidenceBundleHash);
  for (const event of events) {
    requireSource('authority', event.authorityRef);
    requireSource('consent', event.consentRef);
    requireSource('decision', event.decisionRef);
    requireSource('rationale', event.rationaleRef);
    requireSource('instrument', event.instrumentRef);
  }

  const observed = new Map<string, SourceAvailability>();
  for (const source of inventory) {
    if (!hasExactKeys(source, SOURCE_KEYS) || source.subjectHash !== subjectHash ||
        !isRef(source.ref) || !AVAILABILITY.includes(source.availability)) {
      return refuse('invalid_inventory');
    }
    const key = keyFor(source.kind, source.ref);
    if (!required.has(key) || observed.has(key)) return refuse('invalid_inventory');
    observed.set(key, source.availability);
  }

  const gaps: ReconstructionGap[] = [];
  for (const [key, source] of required) {
    const availability = observed.get(key) ?? 'missing';
    if (availability !== 'available') gaps.push(Object.freeze({ ...source, availability }));
  }

  return Object.freeze({
    status: events.length === 0 ? 'no_decisions' : gaps.length > 0 ? 'reference_gaps' : 'references_available',
    gaps: Object.freeze(gaps),
    reconstructionVerified: false,
    publicationAuthorized: false,
  });
}
