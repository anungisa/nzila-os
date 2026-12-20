/**
 * Disposable SQL structural qualification only. These fixture kernel rows do
 * not exercise the real authority-kernel mandate, audit or native grants.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashDecisionSubject, hashDecisionEvent } from '../../lib/icra/traceability/decisionLineage';
import { hashInstitutionalDecisionProposal } from '../../lib/workbook/institutional-decision-binding';

const ddl = readFileSync(resolve(__dirname, '../qualification/oci-decision-journal-candidate.sql'), 'utf8');
const org = '11111111-1111-4111-8111-111111111111';
const other = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const workbook = '22222222-2222-4222-8222-222222222222';
const assessment = '33333333-3333-4333-8333-333333333333';
const subject = '44444444-4444-4444-8444-444444444444';
const ceremony = '55555555-5555-4555-8555-555555555555';
const approval = '66666666-6666-4666-8666-666666666666';
const candidateHash = 'a'.repeat(64);
const evidenceBundleHash = 'b'.repeat(64);
const consentHash = 'c'.repeat(64);
const instrumentHash = 'd'.repeat(64);
const rationaleHash = 'e'.repeat(64);
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE public.workbooks (id uuid PRIMARY KEY, claimed_org_id uuid);
    CREATE TABLE public.icra_assessments (id uuid PRIMARY KEY, claimed_org_id uuid);
    CREATE TABLE public.ue_authority_approval_requests (
      id uuid PRIMARY KEY, organization_id uuid NOT NULL, subject_type text NOT NULL,
      subject_id uuid NOT NULL, status text NOT NULL, risk_class text NOT NULL,
      required_approvals int NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      decided_at timestamptz
    );
    CREATE ROLE union_eyes_runtime NOLOGIN NOBYPASSRLS;
    CREATE ROLE union_eyes_system NOLOGIN NOBYPASSRLS;
  `);
  await db.query('INSERT INTO public.workbooks VALUES ($1,$2)', [workbook, org]);
  await db.query('INSERT INTO public.icra_assessments VALUES ($1,$2)', [assessment, org]);
  await db.exec(ddl);
});
afterEach(async () => { await db.close(); });

async function seedSubject() {
  await db.query(`INSERT INTO oci_ce_candidate.subjects
    (id, organization_id, workbook_id, assessment_id, candidate_hash, evidence_hash)
    VALUES ($1,$2,$3,$4,$5,$6)`, [subject, org, workbook, assessment, candidateHash, evidenceBundleHash]);
}

async function propose(id = ceremony, request = approval, decision = 'adopted', count = 0, head: string | null = null) {
  await db.exec('BEGIN');
  try {
    await db.query(`INSERT INTO oci_ce_candidate.ceremonies
      (id, organization_id, subject_id, approval_request_id, expected_count, expected_head,
       decision, consent_hash, instrument_hash, rationale_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, org, subject, request, count, head, decision, consentHash, instrumentHash, rationaleHash]);
    await db.query(`INSERT INTO public.ue_authority_approval_requests
      (id, organization_id, subject_type, subject_id, status, risk_class, required_approvals)
      VALUES ($1,$2,'oci_decision_subject',$3,'open','high',2)`, [request, org, id]);
    await db.exec('COMMIT');
  } catch (error) {
    await db.exec('ROLLBACK');
    throw error;
  }
}
async function satisfy(request = approval) {
  await db.query(`UPDATE public.ue_authority_approval_requests
    SET status='satisfied', decided_at=clock_timestamp() WHERE id=$1`, [request]);
}
async function record(id = ceremony) {
  return db.query<{ event_hash: string; recorded_at: string; previous_hash: string | null }>(
    `INSERT INTO oci_ce_candidate.events (ceremony_id) VALUES ($1)
      RETURNING event_hash, recorded_at, previous_hash`, [id]);
}

describe('OCI isolated durable decision journal candidate', () => {
  it('binds scope, pins the proposal, advances a checkpoint and matches TypeScript event hashes', async () => {
    await seedSubject();
    await propose();
    const pin = (await db.query<{ proposal_hash: string; proposed_at: string }>(
      'SELECT proposal_hash, oci_ce_candidate.utc_text(proposed_at) AS proposed_at FROM oci_ce_candidate.ceremonies WHERE id=$1', [ceremony],
    )).rows[0]!;
    const scoped = { institutionId: org, assessmentId: assessment, candidateHash, evidenceBundleHash };
    expect(pin.proposal_hash).toBe(hashInstitutionalDecisionProposal({
      version: '1.0.0', ceremonyId: ceremony, workbookId: workbook, subject: scoped,
      approvalRequestId: approval, governingInstrumentHash: instrumentHash, consentHash,
      checkpoint: { count: 0, headHash: null }, proposedAt: pin.proposed_at,
      event: { subjectHash: hashDecisionSubject(scoped), sequence: 1, previousHash: null,
        decision: 'adopted', authorityRef: approval, consentRef: consentHash, decisionRef: ceremony,
        rationaleRef: rationaleHash, instrumentRef: instrumentHash, replacementCandidateHash: null },
    }));
    await satisfy();
    const result = await record();
    const row = result.rows[0]!;
    const subjectHash = hashDecisionSubject({ institutionId: org, assessmentId: assessment, candidateHash, evidenceBundleHash });
    expect(row.event_hash).toBe(hashDecisionEvent({
      subjectHash, sequence: 1, previousHash: null, decision: 'adopted', recordedAt: row.recorded_at,
      authorityRef: approval, consentRef: consentHash, decisionRef: ceremony,
      rationaleRef: rationaleHash, instrumentRef: instrumentHash, replacementCandidateHash: null,
    }));
    const root = await db.query('SELECT event_count, head_hash FROM oci_ce_candidate.subjects WHERE id=$1', [subject]);
    expect(root.rows[0]).toEqual({ event_count: 1, head_hash: row.event_hash });
    await expect(record()).rejects.toThrow();
  });
  it('refuses cross-institution subject association and a missing or unsatisfied approval', async () => {
    await expect(db.query(`INSERT INTO oci_ce_candidate.subjects
      (id, organization_id, workbook_id, assessment_id, candidate_hash, evidence_hash)
      VALUES ($1,$2,$3,$4,$5,$6)`, [subject, other, workbook, assessment, candidateHash, evidenceBundleHash])).rejects.toThrow();
    await seedSubject();
    await expect(record()).rejects.toThrow();
    await propose();
    await expect(record()).rejects.toThrow();
    const root = await db.query('SELECT event_count FROM oci_ce_candidate.subjects WHERE id=$1', [subject]);
    expect(root.rows[0]).toEqual({ event_count: 0 });
  });
  it('refuses wrong-subject approval binding at deferred commit', async () => {
    await seedSubject();
    await db.exec('BEGIN');
    await db.query(`INSERT INTO oci_ce_candidate.ceremonies
      (id, organization_id, subject_id, approval_request_id, expected_count, expected_head, decision, consent_hash, instrument_hash, rationale_hash)
      VALUES ($1,$2,$3,$4,0,NULL,'adopted',$5,$6,$7)`,
      [ceremony, org, subject, approval, consentHash, instrumentHash, rationaleHash]);
    await db.query(`INSERT INTO public.ue_authority_approval_requests
      (id, organization_id, subject_type, subject_id, status, risk_class, required_approvals)
      VALUES ($1,$2,'policy',$3,'open','high',2)`, [approval, org, ceremony]);
    await expect(db.exec('COMMIT')).rejects.toThrow();
    await db.exec('ROLLBACK');
  });
  it('refuses an already-open kernel request as a new proposal', async () => {
    await seedSubject();
    await db.query(`INSERT INTO public.ue_authority_approval_requests
      (id, organization_id, subject_type, subject_id, status, risk_class, required_approvals)
      VALUES ($1,$2,'oci_decision_subject',$3,'open','high',2)`, [approval, org, ceremony]);
    await expect(db.query(`INSERT INTO oci_ce_candidate.ceremonies
      (id, organization_id, subject_id, approval_request_id, expected_count, expected_head, decision, consent_hash, instrument_hash, rationale_hash)
      VALUES ($1,$2,$3,$4,0,NULL,'adopted',$5,$6,$7)`,
      [ceremony, org, subject, approval, consentHash, instrumentHash, rationaleHash])).rejects.toThrow();
  });
  it('refuses changed claimed institution scope after proposal', async () => {
    await seedSubject();
    await propose();
    await satisfy();
    await db.query('UPDATE public.workbooks SET claimed_org_id=$1 WHERE id=$2', [other, workbook]);
    await expect(record()).rejects.toThrow();
  });
  it('refuses stale competing ceremonies and preserves a new disputed state', async () => {
    const c2 = '77777777-7777-4777-8777-777777777777';
    const a2 = '88888888-8888-4888-8888-888888888888';
    const c3 = '99999999-9999-4999-8999-999999999999';
    const a3 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await seedSubject();
    await propose();
    await propose(c2, a2);
    await satisfy();
    await satisfy(a2);
    const first = (await record()).rows[0]!;
    await expect(record(c2)).rejects.toThrow();
    await propose(c3, a3, 'disputed', 1, first.event_hash);
    await satisfy(a3);
    const next = (await record(c3)).rows[0]!;
    expect(next.previous_hash).toBe(first.event_hash);
    const root = await db.query('SELECT event_count, head_hash FROM oci_ce_candidate.subjects WHERE id=$1', [subject]);
    expect(root.rows[0]).toEqual({ event_count: 2, head_hash: next.event_hash });
  });
  it('refuses direct checkpoint modification, historical rewriting and truncation', async () => {
    await seedSubject();
    await propose();
    await satisfy();
    await record();
    for (const sql of [
      'UPDATE oci_ce_candidate.subjects SET event_count=0, head_hash=NULL',
      "UPDATE oci_ce_candidate.ceremonies SET decision='withdrawn'",
      "UPDATE oci_ce_candidate.events SET decision='withdrawn'",
      'DELETE FROM oci_ce_candidate.events',
      'TRUNCATE oci_ce_candidate.events',
    ]) await expect(db.exec(sql)).rejects.toThrow();
  });
  it('grants no runtime or system access to candidate records', async () => {
    await seedSubject();
    for (const role of ['union_eyes_runtime', 'union_eyes_system']) {
      await db.exec('SET ROLE ' + role);
      await expect(db.query('SELECT * FROM oci_ce_candidate.subjects')).rejects.toThrow();
      await expect(db.query('INSERT INTO oci_ce_candidate.events(ceremony_id) VALUES ($1)', [ceremony])).rejects.toThrow();
      await db.exec('RESET ROLE');
    }
  });
});
