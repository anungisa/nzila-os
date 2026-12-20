/**
 * Real PostgreSQL 15/16, disposable database only. Fixture authority rows
 * and superuser mutations exercise structural locking, not production roles.
 */
import pg from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.UE_AUTHORITY_PG_URL;
const fixture = readFileSync(resolve(__dirname,'../qualification/oci-decision-journal-fixture.sql'),'utf8');
const ddl = readFileSync(resolve(__dirname,'../qualification/oci-decision-journal-candidate.sql'),'utf8');
const org='11111111-1111-4111-8111-111111111111', workbook='22222222-2222-4222-8222-222222222222';
const assessment='33333333-3333-4333-8333-333333333333', subject='44444444-4444-4444-8444-444444444444';
const doc='abababab-abab-4bab-8bab-abababababab', candidate='a'.repeat(64), content='b'.repeat(64);
const instrumentDocument='acacacac-acac-4cac-8cac-acacacacacac', instrumentContent='d'.repeat(64);
const manifest=[[doc,1,content]];
const issuanceRule='adadadad-adad-4dad-8dad-adadadadadad';
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const consent={noticeVersion:'ue-workbook-persistence-2026-11-09',purposes:['persist','process','share','checkout'],
  granted:true,grantedAt:'2026-12-01T12:00:00.000Z',withdrawnAt:null};
const consentHash=digest(['oci.workbook-consent.v1',org,workbook,consent.noticeVersion,[...consent.purposes].sort(),true,consent.grantedAt,null]);
const evidenceHash=digest(['1.0.0','oci.evidence-bundle',org,workbook,assessment,candidate,manifest]);
const instrumentHash=digest(['1.0.0','oci.governing-instrument',org,workbook,assessment,instrumentDocument,1,instrumentContent,issuanceRule,1]);

describe.skipIf(!url)('OCI isolated journal on native PostgreSQL',()=>{
  const database='ue_oci_'+randomUUID().replaceAll('-','');
  let admin:pg.Client, setup:pg.Client, a:pg.Client, b:pg.Client;
  let created=false;
  const connect=async()=>{
    const uri=new URL(url!);uri.pathname='/'+database;
    const c=new pg.Client({connectionString:uri.toString()});
    await c.connect();
    await c.query("SET statement_timeout = '10s'");
    return c;
  };
  beforeAll(async()=>{
    admin=new pg.Client({connectionString:url});await admin.connect();
    await admin.query('CREATE DATABASE '+database);created=true;
    setup=await connect();a=await connect();b=await connect();
    const roles=await setup.query("SELECT rolname FROM pg_roles WHERE rolname IN ('union_eyes_runtime','union_eyes_system')");
    expect(roles.rowCount).toBe(2); // the existing native workflow provisions the canonical roles
    const version=Number((await setup.query('SHOW server_version_num')).rows[0].server_version_num);
    expect(version).toBeGreaterThanOrEqual(150000);
  });
  afterAll(async()=>{
    for(const c of [a,b,setup]) await c?.end().catch(()=>undefined);
    if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');
    await admin?.end();
  });
  beforeEach(async()=>{
    // Reset only the uniquely created disposable database; never a live schema.
    for(const c of [a,b])await c.query('ROLLBACK');
    await setup.query('DROP SCHEMA IF EXISTS oci_ce_candidate CASCADE; DROP SCHEMA IF EXISTS audit_security CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await setup.query(fixture);
    await setup.query('INSERT INTO public.workbooks VALUES ($1,$2,$3::jsonb)',[workbook,org,JSON.stringify(consent)]);
    await setup.query('INSERT INTO public.icra_assessments VALUES ($1,$2)',[assessment,org]);
    await setup.query('INSERT INTO public.documents(id,organization_id) VALUES ($1,$2)',[doc,org]);
    await setup.query('INSERT INTO public.document_versions(organization_id,document_id,version_no,content_hash) VALUES ($1,$2,1,$3)',[org,doc,content]);
  await setup.query('INSERT INTO public.documents(id,organization_id) VALUES ($1,$2)', [instrumentDocument,org]);
  await setup.query('INSERT INTO public.document_versions(organization_id,document_id,version_no,content_hash) VALUES ($1,$2,1,$3)',[org,instrumentDocument,instrumentContent]);
  await setup.query(`INSERT INTO public.ue_authority_issuance_rules
    (id,organization_id,domain,operation,version,status,source_instrument,drafted_by,approved_by,activated_at,
     allowed_powers,required_independent_approvals,requires_acceptance,max_term_days,issuer_mandate_kind,issuer_mandate_power)
    VALUES ($1,$2,'executive_office','issue',1,'active',$3,'drafter',ARRAY['reviewer-a','reviewer-b'],clock_timestamp(),
      ARRAY['oci:open','oci:vote','oci:record','oci:resolve_recourse'],2,true,90,'executive_office','oci:issue')`,
    [issuanceRule,org,'sha256:'+instrumentContent]);
    await setup.query(ddl);
  await setup.query(`INSERT INTO oci_ce_candidate.governing_instruments
    (organization_id,workbook_id,assessment_id,document_id,document_version,content_hash,rule_id,rule_version)
    VALUES ($1,$2,$3,$4,1,$5,$6,1)`,[org,workbook,assessment,instrumentDocument,instrumentContent,issuanceRule]);
    await setup.query('INSERT INTO oci_ce_candidate.evidence_bundles(organization_id,workbook_id,assessment_id,candidate_hash,manifest) VALUES ($1,$2,$3,$4,$5::jsonb)',[org,workbook,assessment,candidate,JSON.stringify(manifest)]);
    await setup.query('INSERT INTO oci_ce_candidate.subjects(id,organization_id,workbook_id,assessment_id,candidate_hash,evidence_hash) VALUES ($1,$2,$3,$4,$5,$6)',[subject,org,workbook,assessment,candidate,evidenceHash]);
  });
  async function propose(){
    const ceremony=randomUUID(), approval=randomUUID();
    await setup.query('BEGIN');
    try{
      await setup.query(`INSERT INTO oci_ce_candidate.ceremonies
        (id,organization_id,subject_id,approval_request_id,expected_count,expected_head,decision,consent_hash,instrument_hash,rationale_hash)
        VALUES ($1,$2,$3,$4,0,NULL,'adopted',$5,$6,$7)`,[ceremony,org,subject,approval,consentHash,instrumentHash,'e'.repeat(64)]);
      await setup.query(`INSERT INTO public.ue_authority_approval_requests
        (id,organization_id,subject_type,subject_id,status,risk_class,required_approvals)
        VALUES ($1,$2,'oci_decision_subject',$3,'open','high',2)`,[approval,org,ceremony]);
      await setup.query('COMMIT');
    }catch(error){await setup.query('ROLLBACK');throw error;}
    await setup.query("UPDATE public.ue_authority_approval_requests SET status='satisfied',decided_at=clock_timestamp() WHERE id=$1",[approval]);
    return ceremony;
  }
  const record=(c:pg.Client,id:string)=>c.query('INSERT INTO oci_ce_candidate.events(ceremony_id) VALUES ($1) RETURNING event_hash',[id]);
  async function blocked(){
    const pid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    return pid as number;
  }
  async function waitForLock(pid:number){
    for(let i=0;i<100;i++){
      const r=await setup.query('SELECT cardinality(pg_blocking_pids($1)) AS n',[pid]);
      if(Number(r.rows[0].n)>0)return;
      await new Promise(r=>setTimeout(r,20));
    }
    throw new Error('native contender never reached expected database lock');
  }
  async function raceReject(id:string, mutation:()=>Promise<unknown>, pattern:RegExp){
    const pid=await blocked();
    await a.query('BEGIN');
    try{
      await mutation();
      const contender=record(b,id).then(value=>({ok:true as const,value}),error=>({ok:false as const,error}));
      await waitForLock(pid);
      await a.query('COMMIT');
      const result=await contender;
      expect(result.ok).toBe(false);
      if(!result.ok)expect(String(result.error)).toMatch(pattern);
    }finally{await a.query('ROLLBACK');}
  }
  it('serializes competing approved ceremonies and preserves exactly one journal head',async()=>{
    const first=await propose(), second=await propose();
    await raceReject(second,()=>record(a,first),/checkpoint changed|transition forbidden/);
    const root=(await setup.query('SELECT event_count,head_hash FROM oci_ce_candidate.subjects')).rows[0];
    expect(root.event_count).toBe(1);
    expect((await setup.query('SELECT event_hash FROM oci_ce_candidate.events')).rows).toEqual([{event_hash:root.head_hash}]);
  });
  it('refuses adoption after a concurrent consent withdrawal commits',async()=>{
    const id=await propose();
    await raceReject(id,()=>a.query('UPDATE public.workbooks SET consent=$1::jsonb WHERE id=$2',
      [JSON.stringify({...consent,withdrawnAt:'2026-12-10T12:00:00.000Z'}),workbook]),/consent not current/);
    expect((await setup.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0].event_count).toBe(0);
  });
  it('refuses adoption after a concurrent document version insert commits',async()=>{
    const id=await propose();
    await raceReject(id,()=>a.query('INSERT INTO public.document_versions(organization_id,document_id,version_no,content_hash) VALUES ($1,$2,2,$3)',[org,doc,'2'.repeat(64)]),/evidence not current/);
    expect((await setup.query('SELECT event_count FROM oci_ce_candidate.subjects')).rows[0].event_count).toBe(0);
  });
  it('keeps all runtime and system roles outside the disposable candidate',async()=>{
    for(const role of ['union_eyes_runtime','union_eyes_system']){
      await b.query('SET ROLE '+role);
      try{
        await expect(b.query('SELECT * FROM oci_ce_candidate.subjects')).rejects.toThrow(/permission denied/);
        await expect(b.query('INSERT INTO oci_ce_candidate.events(ceremony_id) VALUES ($1)',[randomUUID()])).rejects.toThrow(/permission denied/);
      }finally{await b.query('RESET ROLE');}
    }
  });
});
