/** Explicit owner-plan execution only. Uses the real canonical admission, separate native platform DB and Azure APIs. */
import {execFileSync} from 'node:child_process'
import {openSync,readFileSync,writeSync,fsyncSync,closeSync,fstatSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {createHash} from 'node:crypto'
import pg from 'pg'
import {admitNarProviderQualificationPlan,NAR_NATIVE_PROVIDER_RETENTION_YEARS} from '../../../tooling/scripts/nar-provider-qualification-contract.mjs'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..')
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const git=(args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()
function target(name:string,database:string){
 const value=process.env[name];if(!value)throw Error('NATIVE_FIXTURE_CONNECTION_REQUIRED')
 const u=new URL(value)
 if(!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||
  u.pathname!=='/'+database||u.search||u.hash||!u.username)throw Error('OWNED_LOOPBACK_NATIVE_FIXTURE_REQUIRED')
 return {value,endpoint:u.hostname+':'+(u.port||'5432')+u.pathname}
}
async function main(){
 const {values}=parseArgs({options:{input:{type:'string'},output:{type:'string'},execute:{type:'boolean',default:false},'plan-sha256':{type:'string'}},strict:true,allowPositionals:false})
 if(!values.input||!values.output||!path.isAbsolute(values.input)||!path.isAbsolute(values.output))throw Error('ABSOLUTE_PRIVATE_PATHS_REQUIRED')
 const input=openSync(values.input,'r');let bytes:Buffer
 try{const s=fstatSync(input);if(!s.isFile()||s.size<1||s.size>4*1024*1024)throw Error('BOUNDED_PLAN_REQUIRED');bytes=readFileSync(input);if(bytes.length!==s.size)throw Error('PLAN_CHANGED')}finally{closeSync(input)}
 const plan=admitNarProviderQualificationPlan(JSON.parse(bytes.toString())),native=plan.nativeSettlement
 const planSha256=createHash('sha256').update(bytes).digest('hex')
 if(values.execute&&values['plan-sha256']!==planSha256)throw Error('PARENT_PLAN_DIGEST_BINDING_REQUIRED')
 if(!native)throw Error('NATIVE_SETTLEMENT_PLAN_REQUIRED')
 const check=()=>{admitNarProviderQualificationPlan(plan);if(git(['rev-parse','HEAD'])!==plan.candidate||git(['status','--porcelain=v1','--untracked-files=all']))throw Error('EXACT_CLEAN_CANDIDATE_REQUIRED')}
 check()
 const output=openSync(values.output,'wx',0o600)
 const save=(event:Record<string,unknown>)=>{writeSync(output,JSON.stringify({contract:native.contract,candidate:plan.candidate,planSha256,authorizationReference:plan.authorizationReference,productionActivated:false,...event})+'\n');fsyncSync(output)}
 let owner:pg.Client|undefined
 let deadline:ReturnType<typeof setTimeout>|undefined
 try{
  save({event:'admitted_plan',executed:false,cases:native.cases.map(c=>({id:c.id,decisionId:c.decisionId,envelopeSha256:hash(c.envelope)})),maxNewObjects:2})
  if(!values.execute)return
  deadline=setTimeout(()=>{process.stderr.write('NAR_NATIVE_QUALIFICATION_DEADLINE_REACHED\n');process.exit(2)},Math.min(240000,Math.max(1,Date.parse(plan.expiresAt)-Date.now())))
  deadline.unref()
  if(process.env.UE_NAR_PROVIDER_QUALIFICATION_ENABLED!=='true'||process.env.UE_NAR_NATIVE_PROVIDER_QUALIFICATION_ENABLED!=='true'||
    process.env.UE_NAR_PREPARED_SETTLEMENT_ENABLED!=='true'||process.env.UE_NAR_V2_SIGNING_ENABLED!=='true'||process.env.NODE_ENV!=='production')throw Error('EXPLICIT_NATIVE_PROVIDER_QUALIFICATION_REQUIRED')
  if(process.env.AZURE_STORAGE_ACCOUNT_NAME!==plan.account||process.env.NAR_AUDIT_CONTAINER_NAME!==plan.container||process.env.AZURE_STORAGE_CONNECTION_STRING||
    (process.env.NAR_LEGAL_HOLD??'true')!=='true'||(process.env.NAR_IMMUTABILITY_LOCK_MODE??'locked')!=='locked'||plan.retentionYears!==NAR_NATIVE_PROVIDER_RETENTION_YEARS)throw Error('EXACT_OWNER_PROVIDER_POLICY_REQUIRED')
  const canonical=target('DATABASE_URL',native.canonicalDatabaseName),system=target('SYSTEM_DATABASE_URL',native.canonicalDatabaseName)
  const platform=target('PLATFORM_DATABASE_URL',native.platformDatabaseName),fixtureOwner=target('UE_NAR_QUALIFICATION_PLATFORM_OWNER_URL',native.platformDatabaseName)
  if(canonical.endpoint!==system.endpoint||platform.endpoint!==fixtureOwner.endpoint||canonical.endpoint===platform.endpoint)throw Error('SEPARATE_NATIVE_DATABASE_BOUNDARIES_REQUIRED')
  owner=new pg.Client({connectionString:fixtureOwner.value,statement_timeout:15000,connectionTimeoutMillis:10000});await owner.connect()
  const current=(await owner.query("SELECT current_database() AS name,current_setting('server_version_num')::int AS version,pg_is_in_recovery() AS recovery")).rows[0]
  if(current.name!==native.platformDatabaseName||current.version<160000||current.version>=170000||current.recovery)throw Error('OWNED_PG16_PRIMARY_REQUIRED')
  const lock=(await owner.query("SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS held",['ue.nar.qualification:'+plan.candidate])).rows[0]
  if(lock.held!==true)throw Error('QUALIFICATION_ALREADY_RUNNING')
  const tables=(await owner.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN('r','p','v','m','S')")).rows
  if(tables.length)throw Error('EMPTY_OWNED_PLATFORM_FIXTURE_REQUIRED')
  const runtimeModule=await import('../lib/audit/nar-prepared-runtime.js'),runtime=(runtimeModule as unknown as {default?:typeof runtimeModule}).default??runtimeModule
  const admissionModule=await import('../lib/audit/nar-provider-qualification-admission.js'),admissions=(admissionModule as unknown as {default?:typeof admissionModule}).default??admissionModule
  const platformModule=await import('../lib/audit/platform-decision-obligation.js'),proof=(platformModule as unknown as {default?:typeof platformModule}).default??platformModule
  const {getDecisionType}=await import('@nzila/decision-core')
  const fence=admissions.createNarProviderQualificationAdmission(plan,plan.candidate)
  // Authenticate every declared immutable producer and exact lease before installing even fixture-only DDL.
  for(const c of native.cases){const read=proof.readPlatformDecisionEnvelope(c.envelope)
   if(read.kind!=='envelope')throw Error('IMMUTABLE_CANONICAL_ENVELOPE_REQUIRED')
   const e=read.envelope,entry=getDecisionType(e.decisionType);if(!entry)throw Error('REGISTERED_PRODUCER_REQUIRED')
   await fence.admit(c.lease,e.decision,{decisionType:e.decisionType,actionType:e.actionType,entry})
  }
  // Prospective DDL is admitted only to this labelled empty loopback fixture. Canonical source is never installed here.
  for(const file of ['20260501_nar_audit_records.sql','20260502_nar_phase3_hardening.sql','20261210_nar_chain_linearity.sql','20261211_nar_chain_slots.sql','20261216_nar_prepared_settlement.sql']){
   await owner.query(readFileSync(path.join(root,'migrations/platform',file),'utf8'))
  }
  const custody=async(id:string)=>(await owner!.query('SELECT original,final,status,intent_sha256 FROM public.audit_nar_prepared_settlements WHERE organization_id=$1 AND decision_id=$2',[plan.fixtureOrganizationId,id])).rows[0]
  const ledger=async(id:string)=>(await owner!.query('SELECT id,nar_hash,storage_uri FROM public.audit_records WHERE organization_id=$1 AND decision_record_id=$2',[plan.fixtureOrganizationId,id])).rows
  for(const c of native.cases){
   check()
   const read=proof.readPlatformDecisionEnvelope(c.envelope)
   if(read.kind!=='envelope'||read.envelope.decisionId!==c.decisionId)throw Error('IMMUTABLE_CANONICAL_ENVELOPE_REQUIRED')
   const e=read.envelope,entry=getDecisionType(e.decisionType);if(!entry)throw Error('REGISTERED_PRODUCER_REQUIRED')
   const context={decisionType:e.decisionType,actionType:e.actionType,entry}
   const additionalAdmission=async()=>{check();await fence.admit(c.lease,e.decision,context)}
   await additionalAdmission()
   const adapter=runtime.createPreparedPlatformNarAdapter(c.lease,additionalAdmission)
   save({event:'case_started',id:c.id,decisionId:c.decisionId,recoveryGeneration:'recoveryGeneration' in c.lease?c.lease.recoveryGeneration:0})
   if(c.id==='ledger_failure_orphan'){
    // Only this exact declared decision can encounter the controlled transient persistence fault.
    await owner.query(`CREATE FUNCTION public.ue_nar_qualification_ledger_fault() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN
      IF NEW.decision_record_id='${c.decisionId}' THEN RAISE EXCEPTION 'OWNED_QUALIFICATION_LEDGER_OUTAGE' USING ERRCODE='08006';END IF;RETURN NEW;END$$;
      CREATE TRIGGER ue_nar_qualification_ledger_fault BEFORE INSERT ON public.audit_records FOR EACH ROW EXECUTE FUNCTION public.ue_nar_qualification_ledger_fault()`)
    let failed=false
    try{await adapter.createProof(e.decision,context)}catch{failed=true}
    finally{await owner.query('DROP TRIGGER ue_nar_qualification_ledger_fault ON public.audit_records;DROP FUNCTION public.ue_nar_qualification_ledger_fault()')}
    const orphan=await custody(c.decisionId)
    if(!failed||orphan?.status!=='stored'||(await ledger(c.decisionId)).length)throw Error('DURABLE_ORPHAN_OBSERVATION_REQUIRED')
    const original=hash(orphan.original),final=hash(orphan.final)
    save({event:'verified_orphan_retained',id:c.id,decisionId:c.decisionId,intentSha256:orphan.intent_sha256,originalSha256:original,receiptSha256:final})
    await additionalAdmission();await adapter.createProof(e.decision,context)
    const recovered=await custody(c.decisionId)
    if(recovered?.status!=='settled'||hash(recovered.original)!==original||hash(recovered.final)!==final)throw Error('EXACT_ORPHAN_RECOVERY_REQUIRED')
   }else{
    const results=await Promise.all([adapter.createProof(e.decision,context),runtime.createPreparedPlatformNarAdapter(c.lease,additionalAdmission).createProof(e.decision,context)])
    if(results[0].auditRecordId!==results[1].auditRecordId||results[0].hash!==results[1].hash||(await ledger(c.decisionId)).length!==1)throw Error('CONCURRENT_EXACT_RECEIPT_REQUIRED')
   }
   await additionalAdmission()
   const observed=await proof.inspectPlatformDecisionProof(c.envelope,{requireProviderObject:true})
   if(observed?.status!=='already_recorded')throw Error('INDEPENDENT_PROVIDER_LEDGER_READBACK_REQUIRED')
   const retained=await custody(c.decisionId),rows=await ledger(c.decisionId)
   save({event:'case_verified',id:c.id,decisionId:c.decisionId,auditRecordId:rows[0].id,intentSha256:retained.intent_sha256,originalSha256:hash(retained.original),receiptSha256:hash(retained.final),storageUriSha256:hash(rows[0].storage_uri)})
  }
  check()
  const counts=(await owner.query('SELECT (SELECT count(*)::int FROM public.audit_nar_prepared_settlements) AS intents,(SELECT count(*)::int FROM public.audit_records) AS records')).rows[0]
  if(counts.intents!==2||counts.records!==2)throw Error('IMMUTABLE_OBJECT_BUDGET_OR_LEDGER_CENSUS_CONFLICT')
  save({event:'qualification_verified',executed:true,nativePostgres:16,actualProvider:true,canonicalLeaseChecks:true,objects:2,ledgerRecords:2,businessMutationReplayed:false,schedulerStarted:false})
 }finally{try{await owner?.end()}finally{if(deadline)clearTimeout(deadline);closeSync(output)}}
}
main().then(()=>process.exit(0)).catch(()=>{process.stderr.write('NAR_NATIVE_PROVIDER_QUALIFICATION_REFUSED_OR_INCOMPLETE\n');process.exit(2)})
