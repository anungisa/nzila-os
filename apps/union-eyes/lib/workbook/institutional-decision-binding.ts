/**
 * C01.2 — exact decision ceremony binding.
 *
 * The kernel's subject UUID must name a unique immutable ceremony, not a
 * reusable assessment or finding. All pinned inputs must come from governed
 * storage in the authorized transaction. This inspection does not establish
 * that storage, confer adoption rights, or permit publication or mutation.
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { isUuid, type SqlExecutor } from '@/lib/authority/store/executor';
import {
  hashDecisionSubject, hashDecisionEvent, inspectDecisionLineage,
  type DecisionSubject, type DecisionCheckpoint, type DecisionEvent,
} from '../icra/traceability/decisionLineage';
import { inspectCollectiveApproval } from './institutional-approval';
import type { InstitutionalWorkbookReadContext } from './institutional-access';

export const INSTITUTIONAL_DECISION_PROPOSAL_VERSION = '1.0.0';

export interface InstitutionalDecisionProposal {
  readonly version: typeof INSTITUTIONAL_DECISION_PROPOSAL_VERSION;
  /** Unique approval-kernel subject UUID, one per proposed event. */
  readonly ceremonyId: string;
  readonly workbookId: string;
  readonly subject: DecisionSubject;
  readonly approvalRequestId: string;
  readonly governingInstrumentHash: string;
  readonly consentHash: string;
  readonly checkpoint: DecisionCheckpoint;
  readonly proposedAt: string;
  /** Immutable decision intent; actual recording time belongs to the transaction. */
  readonly event: Omit<DecisionEvent, 'recordedAt'>;
}

/** Independently pinned facts, never supplied by a client or reconstructed from the proposal. */
export interface PinnedDecisionContext {
  readonly proposalHash: string;
  readonly subject: DecisionSubject;
  readonly workbookId: string;
  readonly governingInstrumentHash: string;
  readonly consentHash: string;
  readonly checkpoint: DecisionCheckpoint;
}
type CurrentContext = Pick<InstitutionalWorkbookReadContext, 'institutionId' | 'workbookId' | 'consentHash'>;
export type DecisionProposalInspection = {
  readonly status: 'unestablished' | 'not_satisfied' | 'recorded_approval_matches';
  readonly adoptionAuthorized: false;
  readonly publicationAuthorized: false;
};

function outcome(status: DecisionProposalInspection['status']): DecisionProposalInspection {
  return Object.freeze({ status, adoptionAuthorized: false, publicationAuthorized: false });
}
function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
function exact(value: unknown, keys: readonly string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
const SUBJECT_KEYS = ['institutionId', 'assessmentId', 'candidateHash', 'evidenceBundleHash'];
const CHECKPOINT_KEYS = ['count', 'headHash'];
const PROPOSAL_KEYS = ['version', 'ceremonyId', 'workbookId', 'subject', 'approvalRequestId', 'governingInstrumentHash', 'consentHash', 'checkpoint', 'proposedAt', 'event'];
const INTENT_KEYS = ['subjectHash', 'sequence', 'previousHash', 'decision', 'authorityRef', 'consentRef', 'decisionRef', 'rationaleRef', 'instrumentRef', 'replacementCandidateHash'];
const PIN_KEYS = ['proposalHash', 'subject', 'workbookId', 'governingInstrumentHash', 'consentHash', 'checkpoint'];
function utcMillis(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const n = Date.parse(value);
  return Number.isFinite(n) && new Date(n).toISOString() === value ? n : null;
}
function validSubject(subject: DecisionSubject): boolean {
  return exact(subject, SUBJECT_KEYS) && isUuid(subject.institutionId) && isUuid(subject.assessmentId) &&
    isHash(subject.candidateHash) && isHash(subject.evidenceBundleHash);
}
function sameCheckpoint(a: DecisionCheckpoint, b: DecisionCheckpoint): boolean {
  return exact(a, CHECKPOINT_KEYS) && exact(b, CHECKPOINT_KEYS) && a.count === b.count && a.headHash === b.headHash;
}

export function hashInstitutionalDecisionProposal(proposal: InstitutionalDecisionProposal): string {
  const event = proposal.event;
  return createHash('sha256').update(JSON.stringify([
    INSTITUTIONAL_DECISION_PROPOSAL_VERSION, 'oci.institutional-decision-ceremony',
    proposal.version, proposal.ceremonyId, proposal.workbookId, hashDecisionSubject(proposal.subject),
    proposal.approvalRequestId, proposal.governingInstrumentHash, proposal.consentHash,
    proposal.checkpoint.count, proposal.checkpoint.headHash, proposal.proposedAt,
    [event.subjectHash, event.sequence, event.previousHash, event.decision, event.authorityRef,
      event.consentRef, event.decisionRef, event.rationaleRef, event.instrumentRef, event.replacementCandidateHash],
  ])).digest('hex');
}

/**
 * Use only with a transaction-scoped executor and independently retrieved pins,
 * current consent and history. This is not a command handler or permission
 * check. A forged or self-pinned context cannot prove institutional authority.
 */
export async function inspectInstitutionalDecisionProposal(
  exec: SqlExecutor,
  current: CurrentContext,
  pinned: PinnedDecisionContext,
  proposal: InstitutionalDecisionProposal,
  history: readonly DecisionEvent[],
  asOf: string,
): Promise<DecisionProposalInspection> {
  if (!current || !exact(proposal, PROPOSAL_KEYS) || !exact(pinned, PIN_KEYS) ||
      proposal.version !== INSTITUTIONAL_DECISION_PROPOSAL_VERSION ||
      ![proposal.ceremonyId, proposal.approvalRequestId, proposal.workbookId, pinned.workbookId,
        current.institutionId, current.workbookId].every(isUuid) ||
      proposal.ceremonyId === proposal.approvalRequestId ||
      !validSubject(proposal.subject) || !validSubject(pinned.subject) ||
      ![proposal.governingInstrumentHash, proposal.consentHash, pinned.proposalHash,
        pinned.governingInstrumentHash, pinned.consentHash, current.consentHash].every(isHash) ||
      proposal.subject.institutionId !== current.institutionId ||
      proposal.workbookId !== current.workbookId || proposal.workbookId !== pinned.workbookId ||
      hashDecisionSubject(proposal.subject) !== hashDecisionSubject(pinned.subject) ||
      proposal.consentHash !== current.consentHash || proposal.consentHash !== pinned.consentHash ||
      proposal.governingInstrumentHash !== pinned.governingInstrumentHash ||
      !sameCheckpoint(proposal.checkpoint, pinned.checkpoint)) {
    return outcome('unestablished');
  }

  const proposedAt = utcMillis(proposal.proposedAt);
  const recordingAt = utcMillis(asOf);
  if (proposedAt === null || recordingAt === null || proposedAt > recordingAt ||
      inspectDecisionLineage(pinned.subject, history, pinned.checkpoint, proposal.proposedAt).status !== 'structurally_consistent') {
    return outcome('unestablished');
  }

  const intent = proposal.event;
  if (!exact(intent, INTENT_KEYS) ||
      intent.authorityRef !== proposal.approvalRequestId ||
      intent.decisionRef !== proposal.ceremonyId ||
      intent.consentRef !== proposal.consentHash ||
      intent.instrumentRef !== proposal.governingInstrumentHash ||
      history.some(previous => previous.authorityRef === proposal.approvalRequestId ||
        previous.decisionRef === proposal.ceremonyId)) return outcome('unestablished');

  const event: DecisionEvent = { ...intent, recordedAt: asOf };
  // The full lineage inspector enforces exact event shape and transition rules.
  // Hash only structurally valid event fields; any serialization failure refuses.
  try {
    const nextCheckpoint = { count: history.length + 1, headHash: hashDecisionEvent(event) };
    if (inspectDecisionLineage(pinned.subject, [...history, event], nextCheckpoint, asOf).status !== 'structurally_consistent' ||
        hashInstitutionalDecisionProposal(proposal) !== pinned.proposalHash) return outcome('unestablished');
  } catch {
    return outcome('unestablished');
  }

  const approval = await inspectCollectiveApproval(exec, {
    institutionId: current.institutionId,
    subjectId: proposal.ceremonyId,
    approvalRequestId: proposal.approvalRequestId,
  }, asOf, proposal.proposedAt);
  if (approval.status === 'recorded_satisfied') return outcome('recorded_approval_matches');
  return outcome(approval.status);
}
