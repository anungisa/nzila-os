/**
 * Disposable SQL structural qualification only. These fixture kernel rows do
 * not exercise the real authority-kernel mandate, audit or native grants.
 */
import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Only this server-side unit fixture replaces the Next.js environment marker.
vi.mock('server-only', () => ({}));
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
const consent = { noticeVersion: 'ue-workbook-persistence-2026-11-09',
  purposes: ['persist', 'process', 'share', 'checkout'], granted: true,
  grantedAt: '2026-12-01T12:00:00.000Z', withdrawnAt: null };
const consentHash = createHash('sha256').update(JSON.stringify([
  'oci.workbook-consent.v1', org, workbook, consent.noticeVersion,
  [...consent.purposes].sort(), true, consent.grantedAt, null,
])).digest('hex');
const instrumentHash = 'd'.repeat(64);
const rationaleHash = 'e'.repeat(64);
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE public.workbooks (id uuid PRIMARY KEY, claimed_org_id uuid, consent jsonb);
    CREATE TABLE public.ue_authority_reviews (id uuid PRIMARY KEY, organization_id uuid NOT NULL,
      review_type text NOT NULL, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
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
  await db.query('INSERT INTO public.workbooks VALUES ($1,$2,$3::jsonb)', [workbook, org, JSON.stringify(consent)]);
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
  it('has exactly one definition for each named SQL object', () => {
    const names = [...ddl.matchAll(/^CREATE (?:CONSTRAINT )?(?:TABLE|FUNCTION|TRIGGER|SCHEMA|INDEX) ([^\s(]+)/gm)]
      .map(match => match[1]);
    expect(names.length).toBeGreaterThan(30);
    expect(new Set(names).size).toBe(names.length);
    expect(ddl.match(/\$fn\$/g)!.length % 2).toBe(0);
  });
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

const review = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
async function readPosture() {
  return (await db.query<{ posture: string }>(
    'SELECT oci_ce_candidate.disclosure_posture($1,$2) AS posture', [org, subject],
  )).rows[0]!.posture;
}
async function hold(head: string, reviewOrg = org) {
  await db.query("INSERT INTO public.ue_authority_reviews (id, organization_id, review_type, status) VALUES ($1,$2,'reconsideration','open')", [review, reviewOrg]);
  await db.query(`INSERT INTO oci_ce_candidate.recourse_holds
    (organization_id, subject_id, review_id, contested_head) VALUES ($1,$2,$3,$4)`,
    [org, subject, review, head]);
}

describe('OCI consent and recourse qualification boundary', () => {
  it('matches the current consent digest and refuses a changed grant after approval', async () => {
    await seedSubject();
    const row = (await db.query<{ digest: string }>('SELECT oci_ce_candidate.current_consent_hash($1,$2) AS digest', [org, workbook])).rows[0]!;
    expect(row.digest).toBe(consentHash);
    await propose();
    await satisfy();
    await db.query('UPDATE public.workbooks SET consent=$1::jsonb WHERE id=$2',
      [JSON.stringify({ ...consent, withdrawnAt: '2026-12-10T12:00:00.000Z' }), workbook]);
    await expect(record()).rejects.toThrow();
    expect(await readPosture()).toBe('consent_unestablished');
  });
  it('refuses malformed purpose sets and replaced consent records', async () => {
    await seedSubject();
    for (const replacement of [
      { ...consent, purposes: ['persist','process','share','checkout','checkout'] },
      { ...consent, grantedAt: 'not-a-date' },
      { ...consent, grantedAt: '2999-12-01T12:00:00.000Z' },
    ]) {
      await db.query('UPDATE public.workbooks SET consent=$1::jsonb WHERE id=$2', [JSON.stringify(replacement), workbook]);
      await expect(propose()).rejects.toThrow();
    }
    await db.query('UPDATE public.workbooks SET consent=$1::jsonb WHERE id=$2', [JSON.stringify(consent), workbook]);
    await propose();
    await satisfy();
    await db.query('UPDATE public.workbooks SET consent=$1::jsonb WHERE id=$2',
      [JSON.stringify({ ...consent, grantedAt: '2026-12-02T12:00:00.000Z' }), workbook]);
    await expect(record()).rejects.toThrow();
  });
  it('holds a contested adopted subject without changing history and never treats review closure as release', async () => {
    await seedSubject();
    await propose();
    await satisfy();
    const first = (await record()).rows[0]!;
    expect(await readPosture()).toBe('authority_unestablished');
    await hold(first.event_hash);
    expect(await readPosture()).toBe('recourse_held');
    const state = (await db.query('SELECT state,event_count FROM oci_ce_candidate.subjects WHERE id=$1',[subject])).rows[0];
    expect(state).toEqual({ state:'adopted', event_count:1 });
    await db.query("UPDATE public.ue_authority_reviews SET status='closed' WHERE id=$1",[review]);
    expect(await readPosture()).toBe('recourse_held');
    await expect(db.exec('DELETE FROM oci_ce_candidate.recourse_holds')).rejects.toThrow();
    await expect(db.exec('TRUNCATE oci_ce_candidate.recourse_holds')).rejects.toThrow();
  });
  it('rejects foreign reviews and incorrect contested checkpoints', async () => {
    await seedSubject();
    await propose();
    await satisfy();
    const first = (await record()).rows[0]!;
    await expect(hold(first.event_hash, other)).rejects.toThrow();
    await db.query('UPDATE public.ue_authority_reviews SET organization_id=$1 WHERE id=$2',[org, review]);
    await expect(db.query(`INSERT INTO oci_ce_candidate.recourse_holds
      (organization_id,subject_id,review_id,contested_head) VALUES ($1,$2,$3,$4)`,
      [org,subject,review,'f'.repeat(64)])).rejects.toThrow();
    expect(await readPosture()).toBe('authority_unestablished');
  });
});

const resolution = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const resolutionApproval = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const secondReview = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const resolutionRationale = '1'.repeat(64);

async function reconsidered() {
  await seedSubject();
  await propose();
  await satisfy();
  const first = (await record()).rows[0]!;
  await hold(first.event_hash);
  const disputeCeremony = '77777777-7777-4777-8777-777777777777';
  const disputeApproval = '88888888-8888-4888-8888-888888888888';
  const finalCeremony = '99999999-9999-4999-8999-999999999999';
  const finalApproval = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await propose(disputeCeremony, disputeApproval, 'disputed', 1, first.event_hash);
  await satisfy(disputeApproval);
  const disputed = (await record(disputeCeremony)).rows[0]!;
  await propose(finalCeremony, finalApproval, 'adopted', 2, disputed.event_hash);
  await satisfy(finalApproval);
  const final = (await record(finalCeremony)).rows[0]!;
  return { first, final };
}

async function proposeRelease(contested: string, current: string, reviewId = review, approvalType = 'oci_recourse_resolution') {
  await db.exec('BEGIN');
  try {
    await db.query(`INSERT INTO oci_ce_candidate.recourse_resolutions
      (id, organization_id, subject_id, review_id, contested_head, resolution_head,
       approval_request_id, rationale_hash, consent_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [resolution, org, subject, reviewId, contested, current, resolutionApproval, resolutionRationale, consentHash]);
    await db.query(`INSERT INTO public.ue_authority_approval_requests
      (id, organization_id, subject_type, subject_id, status, risk_class, required_approvals)
      VALUES ($1,$2,$3,$4,'open','high',2)`, [resolutionApproval,org,approvalType,resolution]);
    await db.exec('COMMIT');
  } catch (error) {
    await db.exec('ROLLBACK');
    throw error;
  }
}
async function release() {
  return db.query('INSERT INTO oci_ce_candidate.recourse_releases(resolution_id) VALUES ($1) RETURNING release_hash', [resolution]);
}

describe('OCI independently bound recourse resolution candidate', () => {
  it('requires a later disputed and reconsidered journal, separate approval and closed review before releasing only that hold', async () => {
    const { first, final } = await reconsidered();
    expect(await readPosture()).toBe('recourse_held');
    await proposeRelease(first.event_hash, final.event_hash);
    await expect(release()).rejects.toThrow();
    await satisfy(resolutionApproval);
    await expect(release()).rejects.toThrow();
    await db.query("UPDATE public.ue_authority_reviews SET status='closed' WHERE id=$1", [review]);
    const receipt = await release();
    expect(receipt.rows).toHaveLength(1);
    expect(await readPosture()).toBe('authority_unestablished');
    expect((await db.query('SELECT count(*)::int AS n FROM oci_ce_candidate.recourse_holds')).rows[0]).toEqual({ n: 1 });
    await expect(release()).rejects.toThrow();
    for (const sql of [
      'DELETE FROM oci_ce_candidate.recourse_releases',
      'TRUNCATE oci_ce_candidate.recourse_resolutions',
      "UPDATE oci_ce_candidate.recourse_resolutions SET rationale_hash=repeat('2',64)",
    ]) await expect(db.exec(sql)).rejects.toThrow();
  });
  it('does not let an unchanged original adoption or a wrong checkpoint resolve a hold', async () => {
    await seedSubject();
    await propose();
    await satisfy();
    const first = (await record()).rows[0]!;
    await hold(first.event_hash);
    await expect(proposeRelease(first.event_hash, first.event_hash)).rejects.toThrow();
    expect(await readPosture()).toBe('recourse_held');
  });
  it('refuses a resolution approval issued for a different subject type', async () => {
    const { first, final } = await reconsidered();
    await expect(proposeRelease(first.event_hash, final.event_hash, review, 'oci_decision_subject')).rejects.toThrow();
    expect(await readPosture()).toBe('recourse_held');
  });
  it('keeps any other unresolved hold active after one exact hold is released', async () => {
    const { first, final } = await reconsidered();
    await db.query("INSERT INTO public.ue_authority_reviews (id,organization_id,review_type,status) VALUES ($1,$2,'appeal','open')", [secondReview,org]);
    await db.query('INSERT INTO oci_ce_candidate.recourse_holds(organization_id,subject_id,review_id,contested_head) VALUES ($1,$2,$3,$4)', [org,subject,secondReview,final.event_hash]);
    await proposeRelease(first.event_hash, final.event_hash);
    await satisfy(resolutionApproval);
    await db.query("UPDATE public.ue_authority_reviews SET status='closed' WHERE id=$1", [review]);
    await release();
    expect(await readPosture()).toBe('recourse_held');
  });
  it('refuses release after consent withdrawal or the resolution checkpoint becomes stale', async () => {
    const { first, final } = await reconsidered();
    await proposeRelease(first.event_hash, final.event_hash);
    await satisfy(resolutionApproval);
    await db.query("UPDATE public.ue_authority_reviews SET status='closed' WHERE id=$1", [review]);
    await db.query('UPDATE public.workbooks SET consent=$1::jsonb WHERE id=$2', [JSON.stringify({...consent,withdrawnAt:'2026-12-10T12:00:00.000Z'}),workbook]);
    await expect(release()).rejects.toThrow();
    await db.query('UPDATE public.workbooks SET consent=$1::jsonb WHERE id=$2', [JSON.stringify(consent),workbook]);
    const nextCeremony = '12121212-1212-4212-8212-121212121212';
    const nextApproval = '13131313-1313-4313-8313-131313131313';
    await propose(nextCeremony,nextApproval,'disputed',3,final.event_hash);
    await satisfy(nextApproval);
    await record(nextCeremony);
    await expect(release()).rejects.toThrow();
    expect(await readPosture()).toBe('recourse_held');
  });
});
