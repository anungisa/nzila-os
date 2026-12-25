/** Owner-scoped synthetic Azure object qualification. No business mutation, ledger write, secret rotation or deletion. */
import { execFileSync } from 'node:child_process'
import { openSync,closeSync,fstatSync,readFileSync,fsyncSync,writeSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { admitNarProviderQualificationPlan,requireCompleteNarProviderQualification } from './nar-provider-qualification-contract.mjs'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')
const git=(args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()
const digest=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex')
async function main(){
 const {values}=parseArgs({options:{input:{type:'string'},output:{type:'string'},execute:{type:'boolean',default:false},'provider-only':{type:'boolean',default:false}},strict:true,allowPositionals:false})
 if(!values.input||!values.output||!path.isAbsolute(values.input)||!path.isAbsolute(values.output))throw Error('ABSOLUTE_PRIVATE_PATHS_REQUIRED')
 const fd=openSync(values.input,'r');let bytes:Buffer
 try{const stat=fstatSync(fd);if(!stat.isFile()||stat.size<1||stat.size>4*1024*1024)throw Error('BOUNDED_PLAN_REQUIRED');bytes=readFileSync(fd);if(bytes.length!==stat.size)throw Error('PLAN_CHANGED')}finally{closeSync(fd)}
 const plan=admitNarProviderQualificationPlan(JSON.parse(bytes.toString('utf8')))
 if(!values['provider-only']&&!plan.nativeSettlement)throw Error('FULL_PROVIDER_NATIVE_PLAN_REQUIRED')
 if(!values['provider-only'])requireCompleteNarProviderQualification(plan)
 const assertCandidate=()=>{if(git(['rev-parse','HEAD'])!==plan.candidate||git(['status','--porcelain=v1','--untracked-files=all'])!=='')throw Error('EXACT_CLEAN_CANDIDATE_REQUIRED')}
 assertCandidate()
 // Prepare and retain every exact input identity before loading any provider credentials.
 const rows=plan.cases.map(c=>({id:c.id,inputSha256:digest(JSON.stringify(c.envelope)),expected:c.expected,expectedReason:c.expectedReason,mode:c.mode}))
 const receipt={contract:plan.contract,candidate:plan.candidate,planSha256:digest(bytes),authorizationReference:plan.authorizationReference,
  scope:values['provider-only']?'PROVIDER_OBJECT_AND_EXACT_CREDENTIAL_ONLY':'PROVIDER_OBJECT_EXACT_CREDENTIAL_AND_NATIVE_SETTLEMENT',productionActivated:false,ledgerWritten:false,objectDeletionPerformed:false,
  ledgerOrphanAndConcurrencyQualification:'not_executed',cases:rows.map(c=>({...c,status:'not_executed',reason:null as string|null,matched:false}))}
 const out=openSync(values.output,'wx',0o600)
 let deadline:ReturnType<typeof setTimeout>|undefined
 let executionEndAt=0
 const save=()=>{writeSync(out,JSON.stringify(receipt)+'\n');fsyncSync(out)}
 try{
  save();if(!values.execute)return
  executionEndAt=Math.min(Date.now()+600000,Date.parse(plan.expiresAt))
  deadline=setTimeout(()=>{process.stderr.write('NAR_PROVIDER_QUALIFICATION_DEADLINE_REACHED\n');process.exit(2)},Math.max(1,executionEndAt-Date.now()))
  deadline.unref()
  if(process.env.UE_NAR_PROVIDER_QUALIFICATION_ENABLED!=='true')throw Error('EXPLICIT_PROVIDER_QUALIFICATION_ACTIVATION_REQUIRED')
  if(process.env.AZURE_STORAGE_ACCOUNT_NAME!==plan.account||process.env.NAR_AUDIT_CONTAINER_NAME!==plan.container||process.env.AZURE_STORAGE_CONNECTION_STRING)
   throw Error('EXACT_OWNER_ACCOUNT_CONTAINER_REQUIRED')
  if((process.env.NAR_LEGAL_HOLD??'true').toLowerCase()!=='true'||(process.env.NAR_IMMUTABILITY_LOCK_MODE??'locked').toLowerCase()!=='locked')throw Error('LOCKED_RETENTION_AND_HOLD_REQUIRED')
  const {resolveNarExactCredential,verifyNarV2RecordEnvelope,uploadNarToAzureImmutableBlob,verifyNarAzureObject,NarExactCredentialError,NarImmutableStorageRetentionError}=await import('../../packages/nar/src/index.js')
  for(let n=0;n<plan.cases.length;n++){
   assertCandidate();if(Date.parse(plan.expiresAt)<=Date.now())throw Error('OWNER_AUTHORITY_EXPIRED')
   const c=plan.cases[n],e=c.envelope as Parameters<typeof verifyNarV2RecordEnvelope>[0] & {seal:{identity:Parameters<typeof resolveNarExactCredential>[0]};record:Parameters<typeof verifyNarAzureObject>[0]}
   let status='unavailable',reason:string|null='NAR_PROVIDER_OPERATION_UNAVAILABLE'
   try{
    const credential=await resolveNarExactCredential(e.seal.identity)
    if(!(await verifyNarV2RecordEnvelope(e,e.seal.identity,credential.secret)).valid){status='conflict';reason='NAR_V2_ENVELOPE_INVALID'}
    else if(c.mode==='create_only'){
     if(e.record.storage!==undefined)throw Error('PRE_STORAGE_OBJECT_REQUIRED')
     const storage=await uploadNarToAzureImmutableBlob(e.record,plan.retentionYears)
     // The upload function itself verifies exact bytes/version/ETag/locked retention/hold before returning.
     if(storage.immutable!==true||!storage.uri.includes('?versionid=')){status='conflict';reason='NAR_IMMUTABLE_STORAGE_OBJECT_IDENTITY_UNVERIFIED'}else{status='verified';reason=null}
    }else{const observed=await verifyNarAzureObject(e.record,{secret:credential.secret,policyFailureReasons:true});status=observed.status;reason=observed.status==='verified'?null:observed.reason}
   }catch(error){
    if(error instanceof NarImmutableStorageRetentionError){status='conflict';reason='PROVIDER_OBJECT_'+error.policyFailure}
    else if(error instanceof Error&&['NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED','NAR_IMMUTABLE_STORAGE_OBJECT_IDENTITY_UNVERIFIED'].includes(error.message)){status='conflict';reason=error.message}
    else if(error instanceof NarExactCredentialError){status='unavailable';reason=error.code}
    else{status='unavailable';reason='NAR_PROVIDER_OPERATION_UNAVAILABLE'}
   }
   receipt.cases[n].status=status;receipt.cases[n].reason=reason;receipt.cases[n].matched=status===c.expected&&(c.expectedReason===undefined||reason===c.expectedReason);save()
  }
  assertCandidate();if(receipt.cases.some(c=>!c.matched)){process.exitCode=1;return}
  if(!values['provider-only']){
   execFileSync(process.execPath,['--import','tsx',path.join(root,'apps/union-eyes/scripts/qualify-nar-native-settlement.mts'),
     '--input',values.input,'--output',values.output+'.native.jsonl','--plan-sha256',digest(bytes),'--execute'],{cwd:root,timeout:Math.max(1,Math.min(240000,executionEndAt-Date.now())),stdio:['ignore','ignore','ignore'],
     env:{...process.env,TSX_TSCONFIG_PATH:path.join(root,'apps/union-eyes/tsconfig.json')}})
   receipt.ledgerWritten=true;receipt.ledgerOrphanAndConcurrencyQualification='verified_in_separate_native_receipt';save()
  }
 }finally{if(deadline)clearTimeout(deadline);closeSync(out)}
}
main().catch(()=>{process.stderr.write('NAR_PROVIDER_QUALIFICATION_ADMISSION_OR_EXECUTION_REFUSED\n');process.exitCode=2})
