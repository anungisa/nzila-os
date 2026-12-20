/**
 * Disposable SQL structural qualification only. These fixture kernel rows do
 * not exercise the real authority-kernel mandate, audit or native grants.
 */
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import type { RLSTx } from '../../lib/db/with-rls-context';
import { persistAtomicAudit } from '../../lib/audit/atomic-audit';
import { appendCanonicalAuditLog } from '../../lib/audit/canonical-audit-chain';
import { createHash, randomUUID } from 'node:crypto';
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
const evidenceDocument = 'abababab-abab-4bab-8bab-abababababab';
const evidenceVersion = 'b'.repeat(64);
const evidenceManifest = [[evidenceDocument, 1, evidenceVersion]];
const evidenceBundleHash = createHash('sha256').update(JSON.stringify([
  '1.0.0','oci.evidence-bundle',org,workbook,assessment,candidateHash,evidenceManifest,
])).digest('hex');
const consent = { noticeVersion: 'ue-workbook-persistence-2026-11-09',
  purposes: ['persist', 'process', 'share', 'checkout'], granted: true,
  grantedAt: '2026-12-01T12:00:00.000Z', withdrawnAt: null };
const consentHash = createHash('sha256').update(JSON.stringify([
  'oci.workbook-consent.v1', org, workbook, consent.noticeVersion,
  [...consent.purposes].sort(), true, consent.grantedAt, null,
])).digest('hex');
const instrumentDocument = 'acacacac-acac-4cac-8cac-acacacacacac';
const instrumentContent = 'd'.repeat(64);
const issuanceRule = 'adadadad-adad-4dad-8dad-adadadadadad';
const instrumentHash = createHash('sha256').update(JSON.stringify([
  '1.0.0','oci.governing-instrument',org,workbook,assessment,
  instrumentDocument,1,instrumentContent,issuanceRule,1,
])).digest('hex');
const rationaleHash = 'e'.repeat(64);
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(readFileSync(resolve(__dirname, '../qualification/oci-decision-journal-fixture.sql'), 'utf8'));
  await db.exec('CREATE ROLE union_eyes_runtime NOLOGIN NOBYPASSRLS; CREATE ROLE union_eyes_system NOLOGIN NOBYPASSRLS;');
  await db.query('INSERT INTO public.workbooks VALUES ($1,$2,$3::jsonb)', [workbook, org, JSON.stringify(consent)]);
  await db.query('INSERT INTO public.icra_assessments VALUES ($1,$2)', [assessment, org]);
  await db.query('INSERT INTO public.documents(id,organization_id) VALUES ($1,$2)', [evidenceDocument,org]);
  await db.query('INSERT INTO public.document_versions(organization_id,document_id,version_no,content_hash) VALUES ($1,$2,1,$3)',[org,evidenceDocument,evidenceVersion]);
  await db.query('INSERT INTO public.documents(id,organization_id) VALUES ($1,$2)', [instrumentDocument,org]);
  await db.query('INSERT INTO public.document_versions(organization_id,document_id,version_no,content_hash) VALUES ($1,$2,1,$3)',[org,instrumentDocument,instrumentContent]);
  await db.query(`INSERT INTO public.ue_authority_issuance_rules
    (id,organization_id,domain,operation,version,status,source_instrument,drafted_by,approved_by,activated_at,
     allowed_powers,required_independent_approvals,requires_acceptance,max_term_days,issuer_mandate_kind,issuer_mandate_power)
    VALUES ($1,$2,'executive_office','issue',1,'active',$3,'drafter',ARRAY['reviewer-a','reviewer-b'],clock_timestamp(),
      ARRAY['oci:open','oci:vote','oci:record','oci:resolve_recourse'],2,true,90,'executive_office','oci:issue')`,
    [issuanceRule,org,'sha256:'+instrumentContent]);
  await db.exec(ddl);
  await db.query(`INSERT INTO oci_ce_candidate.governing_instruments
    (organization_id,workbook_id,assessment_id,document_id,document_version,content_hash,rule_id,rule_version)
    VALUES ($1,$2,$3,$4,1,$5,$6,1)`,[org,workbook,assessment,instrumentDocument,instrumentContent,issuanceRule]);
});
afterEach(async () => { vi.unstubAllEnvs(); await db.close(); });

async function seedSubject() {
  await db.query(`INSERT INTO oci_ce_candidate.evidence_bundles
    (organization_id,workbook_id,assessment_id,candidate_hash,manifest)
    VALUES ($1,$2,$3,$4,$5::jsonb)`, [org,workbook,assessment,candidateHash,JSON.stringify(evidenceManifest)]);
  await db.query(`INSERT INTO oci_ce_candidate.subjects
    (id, organization_id, workbook_id, assessment_id, candidate_hash, evidence_hash)
    VALUES ($1,$2,$3,$4,$5,$6)`, [subject, org, workbook, assessment, candidateHash, evidenceBundleHash]);
}

async function propose(id = ceremony, request = approval, decision = 'adopted', count = 0, head: string | null = null, sourceHash = instrumentHash) {
  await db.exec('BEGIN');
  try {
    await db.query(`INSERT INTO oci_ce_candidate.ceremonies
      (id, organization_id, subject_id, approval_request_id, expected_count, expected_head,
       decision, consent_hash, instrument_hash, rationale_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, org, subject, request, count, head, decision, consentHash, sourceHash, rationaleHash]);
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


describe('OCI evidence custody and existing atomic audit qualification', () => {
  it('pins a nonempty canonical manifest to the institutional candidate', async () => {
    await seedSubject();
    const rows = (await db.query('SELECT bundle_hash FROM oci_ce_candidate.evidence_bundles')).rows;
    expect(rows).toEqual([{bundle_hash:evidenceBundleHash}]);
    await expect(db.exec('DELETE FROM oci_ce_candidate.evidence_bundles')).rejects.toThrow();
    await expect(db.exec('TRUNCATE oci_ce_candidate.evidence_bundles')).rejects.toThrow();
  });
  it('rejects inaccessible, sensitive, foreign or case-linked evidence and ambiguous manifests', async () => {
    for (const statement of [
      "UPDATE public.documents SET privacy_label='privileged'",
      "UPDATE public.documents SET contains_pii=true",
      "UPDATE public.documents SET status='archived'",
      "UPDATE public.documents SET organization_id='"+other+"'",
    ]) {
      await db.query(statement + ' WHERE id=$1',[evidenceDocument]);
      await expect(seedSubject()).rejects.toThrow();
      await db.query("UPDATE public.documents SET privacy_label='public_internal', contains_pii=false, status='active', organization_id=$1 WHERE id=$2",[org,evidenceDocument]);
    }
    await db.query('INSERT INTO public.case_documents(organization_id,document_id) VALUES ($1,$2)',[org,evidenceDocument]);
    await expect(seedSubject()).rejects.toThrow();
    await db.exec('DELETE FROM public.case_documents');
    for (const manifest of [[], [...evidenceManifest,...evidenceManifest], [[evidenceDocument,1,'0'.repeat(64)]]]) {
      await expect(db.query(`INSERT INTO oci_ce_candidate.evidence_bundles
        (organization_id,workbook_id,assessment_id,candidate_hash,manifest) VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [org,workbook,assessment,candidateHash,JSON.stringify(manifest)])).rejects.toThrow();
    }
  });
  it('refuses adoption when a pinned evidence version becomes stale after approval', async () => {
    await seedSubject();
    await propose();
    await satisfy();
    await db.query('INSERT INTO public.document_versions(organization_id,document_id,version_no,content_hash) VALUES ($1,$2,2,$3)',[org,evidenceDocument,'2'.repeat(64)]);
    await expect(record()).rejects.toThrow();
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
  });
  it('withholds adopted evidence that later becomes stale but permits protective dispute', async () => {
    await seedSubject();
    await propose();
    await satisfy();
    const first = (await record()).rows[0]!;
    await db.query("UPDATE public.documents SET status='archived' WHERE id=$1",[evidenceDocument]);
    expect(await readPosture()).toBe('evidence_unestablished');
    const disputeCeremony = '77777777-7777-4777-8777-777777777777';
    const disputeApproval = '88888888-8888-4888-8888-888888888888';
    await propose(disputeCeremony,disputeApproval,'disputed',1,first.event_hash);
    await satisfy(disputeApproval);
    await record(disputeCeremony);
    expect(await readPosture()).toBe('not_adopted');
  });
  it('commits a journal event with the existing atomic audit writer and rolls the entire transaction back on audit failure', async () => {
    vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2','0');
    await seedSubject();
    await propose();
    await satisfy();
    const client = drizzle(db);
    const recordAudited = (action: string) => client.transaction(async tx => {
      const result = await tx.execute(sql`INSERT INTO oci_ce_candidate.events(ceremony_id) VALUES (${ceremony}::uuid) RETURNING event_hash`);
      const eventHash = (result as unknown as {rows: {event_hash:string}[]}).rows[0]!.event_hash;
      await persistAtomicAudit(tx as unknown as RLSTx, {
        organizationId:org, userId:'fixture-actor', action, resourceType:'oci_decision_event',
        resourceId:ceremony, details:{eventHash, evidenceBundleHash},
      });
    });
    await expect(recordAudited('')).rejects.toThrow();
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
    expect((await db.query('SELECT count(*)::int AS n FROM oci_ce_candidate.events')).rows[0]).toEqual({n:0});
    expect((await db.query('SELECT count(*)::int AS n FROM audit_security.audit_logs')).rows[0]).toEqual({n:0});
    await recordAudited('oci.decision.record');
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:1});
    expect((await db.query('SELECT count(*)::int AS n FROM audit_security.audit_logs')).rows[0]).toEqual({n:1});
  });
  it('uses the canonical audit path in v2 mode in the same fixture transaction', async () => {
    vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2','1');
    await seedSubject();
    await propose();
    await satisfy();
    const client = drizzle(db);
    const recordAudited = (action: string) => client.transaction(async tx => {
      const result = await tx.execute(sql`INSERT INTO oci_ce_candidate.events(ceremony_id) VALUES (${ceremony}::uuid) RETURNING event_hash`);
      const eventHash = (result as unknown as {rows:{event_hash:string}[]}).rows[0]!.event_hash;
      await persistAtomicAudit(tx as unknown as RLSTx, {
        organizationId:org,userId:'fixture-actor',action,resourceType:'oci_decision_event',
        resourceId:ceremony,details:{eventHash,evidenceBundleHash},
      });
    });
    await expect(recordAudited('')).rejects.toThrow();
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
    expect((await db.query('SELECT count(*)::int AS n FROM public.audit_logs')).rows[0]).toEqual({n:0});
    await recordAudited('oci.decision.record');
    const row = (await db.query<{details:{eventHash:string},content_hash:string}>('SELECT details,content_hash FROM public.audit_logs')).rows[0]!;
    expect(row.content_hash).toMatch(/^[a-f0-9]{64}$/);
    expect((await db.query('SELECT head_hash FROM oci_ce_candidate.subjects')).rows[0]).toEqual({head_hash:row.details.eventHash});
  });
});

describe('OCI exact governing instrument and issuance-rule source candidate', () => {
  it('pins the instrument document version and adopted rule, refusing arbitrary digest or mutation', async () => {
    await seedSubject();
    expect((await db.query('SELECT instrument_hash FROM oci_ce_candidate.governing_instruments')).rows).toEqual([{instrument_hash:instrumentHash}]);
    await expect(propose(ceremony,approval,'adopted',0,null,'f'.repeat(64))).rejects.toThrow();
    await expect(db.exec('DELETE FROM oci_ce_candidate.governing_instruments')).rejects.toThrow();
    await expect(db.exec('TRUNCATE oci_ce_candidate.governing_instruments')).rejects.toThrow();
    await propose();
    await satisfy();
    await record();
  });
  it('refuses foreign, unadopted, self-approved or structurally inadequate issuance rules', async () => {
    await seedSubject();
    for (const statement of [
      "UPDATE public.ue_authority_issuance_rules SET status='draft'",
      "UPDATE public.ue_authority_issuance_rules SET organization_id='"+other+"'",
      "UPDATE public.ue_authority_issuance_rules SET approved_by=ARRAY['drafter','reviewer-b']",
      "UPDATE public.ue_authority_issuance_rules SET required_independent_approvals=1",
      "UPDATE public.ue_authority_issuance_rules SET source_instrument='unbound citation'",
      "UPDATE public.ue_authority_issuance_rules SET allowed_powers=ARRAY['approve']",
    ]) {
      await db.exec('BEGIN');
      await db.exec(statement);
      const verdict=await db.query<{current:boolean}>('SELECT oci_ce_candidate.instrument_current($1,$2,$3,$4) AS current',[org,workbook,assessment,instrumentHash]);
      expect(verdict.rows[0]!.current).toBe(false);
      await db.exec('ROLLBACK');
    }
  });
  it('refuses recording when an issuance rule retires after approval', async () => {
    await seedSubject();
    await propose();
    await satisfy();
    await db.exec("UPDATE public.ue_authority_issuance_rules SET status='retired',retired_at=clock_timestamp()");
    await expect(record()).rejects.toThrow(/instrument not current/);
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
  });
  it('withholds disclosure after the governing instrument version changes and preserves protective dispute', async () => {
    await seedSubject();await propose();await satisfy();
    const first=(await record()).rows[0]!;
    await db.query('INSERT INTO public.document_versions(organization_id,document_id,version_no,content_hash) VALUES ($1,$2,2,$3)',[org,instrumentDocument,'f'.repeat(64)]);
    expect(await readPosture()).toBe('instrument_unestablished');
    const c='77777777-7777-4777-8777-777777777777', a='88888888-8888-4888-8888-888888888888';
    await propose(c,a,'disputed',1,first.event_hash);await satisfy(a);await record(c);
    expect(await readPosture()).toBe('not_adopted');
  });
  it('refuses recourse release if the underlying issuance rule is retired after approval', async () => {
    const { first, final }=await reconsidered();
    await proposeRelease(first.event_hash,final.event_hash);await satisfy(resolutionApproval);
    await db.query("UPDATE public.ue_authority_reviews SET status='closed' WHERE id=$1",[review]);
    await db.exec("UPDATE public.ue_authority_issuance_rules SET status='retired',retired_at=clock_timestamp()");
    await expect(release()).rejects.toThrow(/instrument not current/);
    expect(await readPosture()).toBe('recourse_held');
  });
});

const issueId='a1010101-0101-4101-8101-010101010101';
const grantId='a2020202-0202-4202-8202-020202020202';
const issueApproval='a3030303-0303-4303-8303-030303030303';
async function pinIssuance(over: {holder?:string; powers?:string[]; days?:number; issuer?:string; future?:boolean} = {}) {
  const holder=over.holder??'holder', issuer=over.issuer??'issuer';
  const powers=over.powers??['oci:open','oci:vote'];
  await db.exec('BEGIN');
  try {
    await db.query(`INSERT INTO oci_ce_candidate.mandate_issuance_proposals
      (id,organization_id,workbook_id,assessment_id,instrument_hash,mandate_id,approval_request_id,
       issuer_user_id,holder_user_id,ceremony_id,powers,effective_at,expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::text[],
        date_trunc('milliseconds',transaction_timestamp())+$13::int*interval '1 minute',
        date_trunc('milliseconds',transaction_timestamp())+$13::int*interval '1 minute'+$12::int*interval '1 day')`,
      [issueId,org,workbook,assessment,instrumentHash,grantId,issueApproval,issuer,holder,ceremony,powers,over.days??30,over.future?1:0]);
    await db.query(`INSERT INTO public.ue_authority_approval_requests
      (id,organization_id,subject_type,subject_id,status,risk_class,required_approvals,proposed_by,subject_author_id)
      VALUES ($1,$2,'oci_mandate_issuance',$3,'open','high',2,$4,$5)`,[issueApproval,org,issueId,issuer,holder]);
    await db.exec('COMMIT');
  } catch(error){await db.exec('ROLLBACK');throw error;}
}
async function voteIssuance(voters=['voter-a','voter-b'], delegated=false) {
  for(const v of voters)await db.query(`INSERT INTO public.ue_authority_approval_decisions
    (organization_id,approval_request_id,approver_user_id,authority_line_user_id,delegation_id,decision)
    VALUES ($1,$2,$3,$3,$4,'approved')`,[org,issueApproval,v,delegated?approval:null]);
  await satisfy(issueApproval);
}
async function materializeGrant() {
  await db.query(`INSERT INTO public.ue_authority_mandates
    (id,organization_id,principal_user_id,kind,powers,scope,source_instrument,granted_by,
     effective_at,expires_at,issuance_rule_id,approval_request_id,requires_acceptance)
    SELECT mandate_id,organization_id,holder_user_id,'executive_office',powers,
      jsonb_build_object('resourceIds',jsonb_build_array(ceremony_id::text)),
      'sha256:'||instrument_hash,issuer_user_id,effective_at,expires_at,$2,approval_request_id,true
    FROM oci_ce_candidate.mandate_issuance_proposals WHERE id=$1`,[issueId,issuanceRule]);
}
async function acceptGrant(actor='holder') {
  await db.query(`INSERT INTO public.ue_authority_acceptances
    (organization_id,instrument_type,instrument_id,accepted_by) VALUES ($1,'mandate',$2,$3)`,[org,grantId,actor]);
}
const receipt=()=>db.query('INSERT INTO oci_ce_candidate.mandate_issuance_receipts(proposal_id) VALUES ($1) RETURNING receipt_hash',[issueId]);
describe('OCI exact mandate issuance structural receipt candidate',()=>{
  it('pins the grant before approval and records only the exact accepted grant with direct independent votes',async()=>{
    await pinIssuance();await voteIssuance();await materializeGrant();await acceptGrant();
    expect((await receipt()).rows).toHaveLength(1);
    await expect(receipt()).rejects.toThrow();
    await expect(db.exec('DELETE FROM oci_ce_candidate.mandate_issuance_proposals')).rejects.toThrow();
    await expect(db.exec('TRUNCATE oci_ce_candidate.mandate_issuance_receipts')).rejects.toThrow();
  });
  it('refuses self-issued, overlong, excessive or duplicate powers',async()=>{
    for(const over of [{holder:'issuer'},{days:91},{powers:['oci:issue']},{powers:['oci:vote','oci:vote']}])
      await expect(pinIssuance(over)).rejects.toThrow();
  });
  it('refuses a satisfied flag without exact distinct independent direct votes',async()=>{
    await pinIssuance();await voteIssuance(['holder','voter-b']);await materializeGrant();await acceptGrant();
    await expect(receipt()).rejects.toThrow(/issuance votes/);
  });
  it('refuses delegated votes and missing vote evidence',async()=>{
    await pinIssuance();await voteIssuance(['voter-a','voter-b'],true);await materializeGrant();await acceptGrant();
    await expect(receipt()).rejects.toThrow(/issuance votes/);
    await db.exec('DELETE FROM public.ue_authority_approval_decisions');
    await expect(receipt()).rejects.toThrow(/issuance votes/);
  });
  it('refuses changes to the actual holder, powers, scope, term, or governing source',async()=>{
    await pinIssuance();await voteIssuance();await materializeGrant();await acceptGrant();
    for(const statement of [
      "UPDATE public.ue_authority_mandates SET principal_user_id='other-holder'",
      "UPDATE public.ue_authority_mandates SET powers=ARRAY['oci:record']",
      "UPDATE public.ue_authority_mandates SET scope='{}'::jsonb",
      "UPDATE public.ue_authority_mandates SET expires_at=expires_at+interval '1 day'",
      "UPDATE public.ue_authority_mandates SET source_instrument='other-source'",
    ]){
      await db.exec('BEGIN');await db.exec(statement);
      await expect(receipt()).rejects.toThrow(/exact mandate/);
      await db.exec('ROLLBACK');
    }
  });
  it('refuses missing or incorrect holder acceptance and retired governing rule',async()=>{
    await pinIssuance();await voteIssuance();await materializeGrant();
    await expect(receipt()).rejects.toThrow(/holder acceptance/);
    await acceptGrant('other-holder');
    await expect(receipt()).rejects.toThrow(/holder acceptance/);
    await db.exec('DELETE FROM public.ue_authority_acceptances');await acceptGrant();
    await db.exec("UPDATE public.ue_authority_issuance_rules SET status='retired',retired_at=clock_timestamp()");
    await expect(receipt()).rejects.toThrow(/instrument not current/);
  });
});

async function currentReceipt(over: {institution?:string; wb?:string; assess?:string; ceremonyId?:string;
  actor?:string; source?:string; operation?:string; mandate?:string}={}) {
  return (await db.query<{receipt_hash:string|null}>(
    'SELECT oci_ce_candidate.current_mandate_receipt($1,$2,$3,$4,$5,$6,$7,$8) AS receipt_hash',
    [over.institution??org,over.wb??workbook,over.assess??assessment,over.ceremonyId??ceremony,
      over.actor??'holder',over.source??instrumentHash,over.operation??'vote',over.mandate??grantId])).rows[0]!.receipt_hash;
}
describe('OCI current issuance receipt inspection',()=>{
  it('requires an existing receipt, exact scope and the specifically conferred operation',async()=>{
    await pinIssuance();await voteIssuance();await materializeGrant();await acceptGrant();
    expect(await currentReceipt()).toBeNull();
    const result=await receipt();
    const expected=(result.rows[0] as {receipt_hash:string}).receipt_hash;
    expect(await currentReceipt()).toBe(expected);
    for(const over of [{institution:other},{wb:other},{assess:other},{ceremonyId:other},
      {actor:'other-holder'},{source:'f'.repeat(64)},{operation:'record'},{mandate:other}])
      expect(await currentReceipt(over)).toBeNull();
  });
  it('does not treat an accepted future grant as currently effective',async()=>{
    await pinIssuance({future:true});await voteIssuance();await materializeGrant();await acceptGrant();await receipt();
    expect(await currentReceipt()).toBeNull();
  });
  it('refuses current use after suspension, revocation or source retirement without deleting history',async()=>{
    await pinIssuance();await voteIssuance();await materializeGrant();await acceptGrant();await receipt();
    for(const statement of [
      "UPDATE public.ue_authority_mandates SET status='suspended'",
      "UPDATE public.ue_authority_mandates SET status='revoked',revoked_at=clock_timestamp()",
      "UPDATE public.ue_authority_issuance_rules SET status='retired',retired_at=clock_timestamp()",
    ]){
      await db.exec('BEGIN');await db.exec(statement);
      expect(await currentReceipt()).toBeNull();
      expect((await db.query('SELECT count(*)::int AS n FROM oci_ce_candidate.mandate_issuance_receipts')).rows[0]).toEqual({n:1});
      await db.exec('ROLLBACK');
    }
  });
  it('detects replacement of an otherwise structurally valid approval vote or acceptance row',async()=>{
    await pinIssuance();await voteIssuance();await materializeGrant();await acceptGrant();await receipt();
    await db.exec("UPDATE public.ue_authority_approval_decisions SET id=gen_random_uuid() WHERE approver_user_id='voter-a'");
    expect(await currentReceipt()).toBeNull();
  });
  it('refuses a missing or replaced acceptance after receipt recording',async()=>{
    await pinIssuance();await voteIssuance();await materializeGrant();await acceptGrant();await receipt();
    await db.exec('DELETE FROM public.ue_authority_acceptances');
    expect(await currentReceipt()).toBeNull();
    await acceptGrant();
    expect(await currentReceipt()).toBeNull();
  });
});

async function seedCommandMandate(holder:string,power:string) {
  const proposal=randomUUID(), grant=randomUUID(), request=randomUUID();
  await db.exec('BEGIN');
  try {
    await db.query(`INSERT INTO oci_ce_candidate.mandate_issuance_proposals
      (id,organization_id,workbook_id,assessment_id,instrument_hash,mandate_id,approval_request_id,
       issuer_user_id,holder_user_id,ceremony_id,powers,effective_at,expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'issuance-officer',$8,$9,ARRAY[$10]::text[],
        date_trunc('milliseconds',transaction_timestamp()),
        date_trunc('milliseconds',transaction_timestamp())+interval '30 days')`,
      [proposal,org,workbook,assessment,instrumentHash,grant,request,holder,ceremony,power]);
    await db.query(`INSERT INTO public.ue_authority_approval_requests
      (id,organization_id,subject_type,subject_id,status,risk_class,required_approvals,proposed_by,subject_author_id)
      VALUES ($1,$2,'oci_mandate_issuance',$3,'open','high',2,'issuance-officer',$4)`,[request,org,proposal,holder]);
    await db.exec('COMMIT');
  } catch(error){await db.exec('ROLLBACK');throw error;}
  for(const voter of ['grant-reviewer-a','grant-reviewer-b'])await db.query(`INSERT INTO public.ue_authority_approval_decisions
    (organization_id,approval_request_id,approver_user_id,authority_line_user_id,decision)
    VALUES ($1,$2,$3,$3,'approved')`,[org,request,voter]);
  await satisfy(request);
  await db.query(`INSERT INTO public.ue_authority_mandates
    (id,organization_id,principal_user_id,kind,powers,scope,source_instrument,granted_by,
     effective_at,expires_at,issuance_rule_id,approval_request_id,requires_acceptance)
    SELECT mandate_id,organization_id,holder_user_id,'executive_office',powers,
      jsonb_build_object('resourceIds',jsonb_build_array(ceremony_id::text)),
      'sha256:'||instrument_hash,issuer_user_id,effective_at,expires_at,$2,approval_request_id,true
    FROM oci_ce_candidate.mandate_issuance_proposals WHERE id=$1`,[proposal,issuanceRule]);
  await db.query(`INSERT INTO public.ue_authority_acceptances
    (organization_id,instrument_type,instrument_id,accepted_by) VALUES ($1,'mandate',$2,$3)`,[org,grant,holder]);
  await db.query('INSERT INTO oci_ce_candidate.mandate_issuance_receipts(proposal_id) VALUES ($1)',[proposal]);
  return grant;
}
async function setupBoundDecision() {
  await seedSubject();
  const recorder=await seedCommandMandate('recorder','oci:record');
  await seedCommandMandate('proposer','oci:open');
  const voterA=await seedCommandMandate('decision-voter-a','oci:vote');
  const voterB=await seedCommandMandate('decision-voter-b','oci:vote');
  await propose();
  await db.query("UPDATE public.ue_authority_approval_requests SET proposed_by='proposer',subject_author_id='author' WHERE id=$1",[approval]);
  for(const voter of ['decision-voter-a','decision-voter-b'])await db.query(`INSERT INTO public.ue_authority_approval_decisions
    (organization_id,approval_request_id,approver_user_id,authority_line_user_id,decision)
    VALUES ($1,$2,$3,$3,'approved')`,[org,approval,voter]);
  await satisfy();
  return {recorder,voterA,voterB};
}
async function boundRecord(grant:string,actor='recorder',tenant=org) {
  const client=drizzle(db);
  return client.transaction(async tx=>{
    await tx.execute(sql`SELECT set_config('app.current_user_id',${actor},true),set_config('app.current_org_id',${tenant},true)`);
    const result=await tx.execute(sql`SELECT oci_ce_candidate.record_bound_decision(${org}::uuid,${ceremony}::uuid,${grant}::uuid) AS event_hash`);
    const hash=(result as unknown as {rows:{event_hash:string}[]}).rows[0]!.event_hash;
    await appendCanonicalAuditLog(tx as unknown as RLSTx,{
      organizationId:org,userId:actor,action:'oci.decision.record',resourceType:'oci_decision_event',
      resourceId:ceremony,details:{eventHash:hash},
    });
    return hash;
  });
}
describe('OCI isolated receipt-bound decision recording',()=>{
  it('records only a distinct recorder with exact open and voting receipts and retains one immutable command record',async()=>{
    const {recorder}=await setupBoundDecision();
    const hash=await boundRecord(recorder);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect((await db.query('SELECT head_hash,event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({head_hash:hash,event_count:1});
    expect((await db.query('SELECT actor_user_id,event_hash FROM oci_ce_candidate.bound_recordings')).rows[0]).toEqual({actor_user_id:'recorder',event_hash:hash});
    await expect(boundRecord(recorder)).rejects.toThrow();
    await expect(db.exec('DELETE FROM oci_ce_candidate.bound_recordings')).rejects.toThrow();
  });
  it('refuses actor or tenant substitution, a vote-only mandate and missing session',async()=>{
    const {recorder,voterA}=await setupBoundDecision();
    await expect(boundRecord(recorder,'other-holder')).rejects.toThrow();
    await expect(boundRecord(recorder,'recorder',other)).rejects.toThrow();
    await expect(boundRecord(voterA,'decision-voter-a')).rejects.toThrow();
    await expect(db.query('SELECT oci_ce_candidate.record_bound_decision($1,$2,$3)',[org,ceremony,recorder])).rejects.toThrow();
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
  });
  it('refuses a satisfied request with missing, substituted or delegated votes',async()=>{
    const {recorder}=await setupBoundDecision();
    for(const mutation of [
      "DELETE FROM public.ue_authority_approval_decisions WHERE approver_user_id='decision-voter-a'",
      "UPDATE public.ue_authority_approval_decisions SET approver_user_id='unbound',authority_line_user_id='unbound' WHERE approver_user_id='decision-voter-a'",
      "UPDATE public.ue_authority_approval_decisions SET delegation_id=gen_random_uuid() WHERE approver_user_id='decision-voter-a'",
    ]){
      await db.exec('BEGIN');await db.exec(mutation);
      await db.query("SELECT set_config('app.current_user_id','recorder',true),set_config('app.current_org_id',$1,true)",[org]);
      await expect(db.query('SELECT oci_ce_candidate.record_bound_decision($1,$2,$3)',[org,ceremony,recorder])).rejects.toThrow();
      await db.exec('ROLLBACK');
    }
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
  });
  it('refuses a vote when its receipt is revoked after approval',async()=>{
    const {recorder,voterA}=await setupBoundDecision();
    await db.query("UPDATE public.ue_authority_mandates SET status='revoked',revoked_at=clock_timestamp() WHERE id=$1",[voterA]);
    await expect(boundRecord(recorder)).rejects.toThrow();
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
  });
  it('rolls back bound recording, journal checkpoint and command record on canonical audit failure',async()=>{
    vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2','1');
    const {recorder}=await setupBoundDecision();
    const client=drizzle(db);
    const run=(action:string)=>client.transaction(async tx=>{
      await tx.execute(sql`SELECT set_config('app.current_user_id','recorder',true),set_config('app.current_org_id',${org},true)`);
      const result=await tx.execute(sql`SELECT oci_ce_candidate.record_bound_decision(${org}::uuid,${ceremony}::uuid,${recorder}::uuid) AS event_hash`);
      const hash=(result as unknown as {rows:{event_hash:string}[]}).rows[0]!.event_hash;
      await persistAtomicAudit(tx as unknown as RLSTx,{organizationId:org,userId:'recorder',action,
        resourceType:'oci_decision_event',resourceId:ceremony,details:{eventHash:hash}});
    });
    await expect(run('')).rejects.toThrow();
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
    expect((await db.query('SELECT count(*)::int AS n FROM oci_ce_candidate.bound_recordings')).rows[0]).toEqual({n:0});
    await run('oci.decision.record');
    expect((await db.query('SELECT count(*)::int AS n FROM public.audit_logs')).rows[0]).toEqual({n:1});
  });
});

describe('OCI mandatory canonical audit commit constraint',()=>{
  const run=async(grant:string, mode:'missing'|'wrong_actor'|'wrong_hash'|'duplicate'|'valid'|'old_row')=>{
    const client=drizzle(db);
    return client.transaction(async tx=>{
      await tx.execute(sql`SELECT set_config('app.current_user_id','recorder',true),set_config('app.current_org_id',${org},true)`);
      const result=await tx.execute(sql`SELECT oci_ce_candidate.record_bound_decision(${org}::uuid,${ceremony}::uuid,${grant}::uuid) AS event_hash`);
      const hash=(result as unknown as {rows:{event_hash:string}[]}).rows[0]!.event_hash;
      if(mode!=='missing'){
        const entry={organizationId:org,userId:mode==='wrong_actor'?'other-holder':'recorder',
          action:'oci.decision.record',resourceType:'oci_decision_event',resourceId:ceremony,
          details:{eventHash:mode==='wrong_hash'?'0'.repeat(64):hash}};
        await appendCanonicalAuditLog(tx as unknown as RLSTx,entry);
        if(mode==='duplicate')await appendCanonicalAuditLog(tx as unknown as RLSTx,entry);
        if(mode==='old_row')await tx.execute(sql`UPDATE public.audit_logs SET created_at=transaction_timestamp()-interval '1 day'`);
      }
    });
  };
  const assertEmpty=async()=>{
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:0});
    expect((await db.query('SELECT count(*)::int AS n FROM oci_ce_candidate.bound_recordings')).rows[0]).toEqual({n:0});
    expect((await db.query('SELECT count(*)::int AS n FROM public.audit_logs')).rows[0]).toEqual({n:0});
  };
  it('refuses commit without an audit row even when the bound command returns a hash',async()=>{
    const {recorder}=await setupBoundDecision();
    await expect(run(recorder,'missing')).rejects.toThrow(/canonical audit/);
    await assertEmpty();
  });
  it('refuses wrong actor and mismatched event hash on commit',async()=>{
    const {recorder}=await setupBoundDecision();
    for(const mode of ['wrong_actor','wrong_hash'] as const){
      await expect(run(recorder,mode)).rejects.toThrow(/canonical audit/);
      await assertEmpty();
    }
  });
  it('refuses duplicate matching audit entries and backdated audit entries',async()=>{
    const {recorder}=await setupBoundDecision();
    for(const mode of ['duplicate','old_row'] as const){
      await expect(run(recorder,mode)).rejects.toThrow(/canonical audit/);
      await assertEmpty();
    }
  });
  it('commits one exact canonical audit entry with the bound recording',async()=>{
    const {recorder}=await setupBoundDecision();
    await run(recorder,'valid');
    const row=(await db.query('SELECT b.event_hash,a.details FROM oci_ce_candidate.bound_recordings b JOIN public.audit_logs a ON a.resource_id=b.ceremony_id::text')).rows[0] as {event_hash:string;details:{eventHash:string}};
    expect(row.details.eventHash).toBe(row.event_hash);
    expect((await db.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0]).toEqual({event_count:1});
  });
});
