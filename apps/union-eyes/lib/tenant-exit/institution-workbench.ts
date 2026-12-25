import {createPublicKey,randomUUID} from 'node:crypto'
import type {RLSTx} from '@/lib/db/with-rls-context'
import {drizzleExecutor,kernelDeps} from '@/lib/authority/store/route-adapter'
import {appendInstrumentVersion,instrumentContentHash,readInstrumentHistory} from '@/lib/authority/store/governance-instruments'
import {persistAtomicAudit} from '@/lib/audit/atomic-audit'
import {requireOperationalAdministrator} from '@/lib/operations/control-authority'
import {readInformationInventory} from '@/lib/retention/information-inventory'
import {assertExitPortabilityPrivacyIn} from '@/db/auth/tenant-exit-portability-privacy'
import {readInstitutionCatalogue,assertCatalogueClassification} from './institution-catalogue'
import {institutionClassificationSchema} from './institution-catalogue-contract'
import {institutionEncryptionPublicKey} from './institution-key-capsule'
import {admitInstitutionCaptureIn} from './institution-capture'
import {requireCurrentExitAuthority} from './classified-capture'
import {institutionWorkbenchAction,institutionWorkbenchSchema} from './institution-workbench-contract'
import {institutionExitRuntime} from './institution-runtime'
import {providerTransferWitnessKeyDigest} from './provider-transfer-verification'
import {transferEnrollmentSchema} from './transfer-enrollment-contract'
import type {TenantExitActor} from './contract'
import {previewInstitutionDocumentCandidateIn} from './institution-document-custody'
const privateKey=(id:string)=>'exit-portability.'+id
async function prepare(tx:RLSTx,actor:TenantExitActor,programmeId:string){
 await requireOperationalAdministrator(tx,actor)
 const exec=drizzleExecutor(tx),key=privateKey(programmeId)
 await assertExitPortabilityPrivacyIn(exec,key)
 await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ue_instrument:${actor.organizationId}:policy:${key}`])
 const programme=(await exec.query<{phase:string;revocation:unknown}>('SELECT phase,revocation FROM public.ue_tenant_exit_programmes WHERE organization_id=$1 AND id=$2',[actor.organizationId,programmeId])).rows[0]
 if(!programme)throw Error('EXIT_PROGRAMME_NOT_FOUND')
 return {exec,key,programme}
}
export async function readInstitutionWorkbench(tx:RLSTx,actor:TenantExitActor,programmeId:string){
 const {exec,key,programme}=await prepare(tx,actor,programmeId),catalogue=await readInstitutionCatalogue(exec),inventory=await readInformationInventory(tx,actor)
 const history=await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key}),parsed=institutionClassificationSchema.safeParse(history.current?.content)
 const info=async(version:NonNullable<typeof history.current>)=>({id:version.id,contentSha256:version.contentSha256,approvalRequestId:version.approvalRequestId,approvedAt:version.approvedAt,liveQuorum:(await exec.query<{allowed:boolean}>('SELECT public.ue_exit_classification_current($1,$2,NULL) allowed',[actor.organizationId,version.id])).rows[0]?.allowed===true})
 const classification=history.current&&parsed.success?{version:await info(history.current),content:parsed.data}:null
 const enrollment=classification?(await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key:'exit-transfer-enrollment.'+classification.content.transferOperationId})).current:null
 const lifecycle=(await exec.query<{event_type:string;payload:Record<string,unknown>}>('SELECT event_type,payload FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1 AND programme_id=$2 ORDER BY created_at DESC,id DESC LIMIT 2048',[actor.organizationId,programmeId])).rows
 const upload=lifecycle.find(e=>e.event_type==='transfer_upload_checkpoint')?.payload,receipt=lifecycle.find(e=>e.event_type==='transfer_verified')?.payload.receipt as Record<string,unknown>|undefined
 const configured=institutionExitRuntime(actor.organizationId)
 return institutionWorkbenchSchema.parse({organizationId:actor.organizationId,programmeId,actorId:actor.userId,phase:programme.phase,catalogue,
 inventory:inventory.state==='adopted'?{versionId:inventory.version.id,contentSha256:inventory.version.digest}:null,classification,
 pending:history.versions.filter(v=>!v.approvedAt).map(v=>({id:v.id,approvalRequestId:v.approvalRequestId,contentSha256:v.contentSha256})),enrollment:enrollment?await info(enrollment):null,
 provider:configured?{providerPrincipalId:configured.provider.providerPrincipalId,destinationId:configured.provider.destinationId,witnessId:configured.witnessKey.witnessId,witnessKeySha256:providerTransferWitnessKeyDigest(configured.witnessKey.publicKey)}:null,
 transfer:classification&&(upload||receipt)?{operationId:classification.content.transferOperationId,uploadedParts:Array.isArray(upload?.objects)?upload.objects.length:Number(receipt?.objectCount??0),finished:upload?.finished===true,recipientDecryptionVerified:receipt?.recipientDecryptionVerified===true,manifestDelivered:receipt?.manifestDelivered===true,objectSetSha256:receipt?.objectSetSha256??null,recipientEncryptionSha256:receipt?.recipientEncryptionSha256??null}:null,
 closure:programme.phase==='access_revoked'?programme.revocation:null})
}
function ed25519(raw:string){const der=Buffer.from(raw,'base64'),key=createPublicKey({key:der,format:'der',type:'spki'});if(key.asymmetricKeyType!=='ed25519'||der.toString('base64')!==raw||!key.export({format:'der',type:'spki'}).equals(der))throw Error('EXIT_IDENTITY_PUBLIC_KEY_INVALID');return raw}
export async function inspectInstitutionWorkbenchDocument(tx:RLSTx,actor:TenantExitActor,programmeId:string,input:{documentId:string;versionId:string}){
 const {programme}=await prepare(tx,actor,programmeId)
 if(programme.phase!=='authorized')throw Error('EXIT_CLASSIFICATION_CAPTURE_ALREADY_STARTED')
 return previewInstitutionDocumentCandidateIn(tx,actor,programmeId,input)
}
export async function proposeInstitutionWorkbench(tx:RLSTx,actor:TenantExitActor,programmeId:string,raw:unknown){
 const input=institutionWorkbenchAction.parse(raw),{exec,key,programme}=await prepare(tx,actor,programmeId)
 if(input.action==='inspect_document')throw Error('EXIT_DOCUMENT_INSPECTION_ACTION_REQUIRED')
 if(input.namedApproverIds.includes(actor.userId))throw Error('EXIT_INDEPENDENT_REVIEWERS_REQUIRED')
 await requireCurrentExitAuthority(tx,actor,programmeId)
 let targetKey=key,content:unknown,sourceInstrument:string
 if(input.action==='propose_classification'){
  if(programme.phase!=='authorized')throw Error('EXIT_CLASSIFICATION_CAPTURE_ALREADY_STARTED')
  if((await exec.query("SELECT id FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1 AND programme_id=$2 AND event_type='capture_checkpoint' LIMIT 1",[actor.organizationId,programmeId])).rows.length)throw Error('EXIT_CLASSIFICATION_CAPTURE_ALREADY_STARTED')
  const plan=input.classification,inventory=await readInformationInventory(tx,actor)
  if(plan.organizationId!==actor.organizationId||plan.programmeId!==programmeId||plan.capturePrincipalId!==actor.userId||plan.state!=='active'||plan.validFrom>Date.now()||plan.expiresAt<=Date.now()||inventory.state!=='adopted'||plan.informationInventory.versionId!==inventory.version.id||plan.informationInventory.contentSha256!==inventory.version.digest||!(plan.relations.some(r=>r.disposition==='portable')||plan.documents.some(d=>d.disposition==='portable')))throw Error('EXIT_CLASSIFICATION_EXACT_SCOPE_REQUIRED')
  institutionEncryptionPublicKey(input.recipientEncryptionPublicKey,plan.recipientEncryption.sha256)
  assertCatalogueClassification(await readInstitutionCatalogue(exec),plan)
  content=plan;sourceInstrument=plan.sourceInstrument
 }else{
  const admitted=await admitInstitutionCaptureIn(tx,actor,programmeId),plan=admitted.plan,configured=institutionExitRuntime(actor.organizationId)
  if(!configured||configured.provider.destinationId!==plan.destinationId)throw Error('EXIT_INSTITUTION_PROVIDER_CONFIGURATION_REQUIRED')
  const programme=(await exec.query<{manifest_sha256:string}>('SELECT manifest_sha256 FROM public.ue_tenant_exit_programmes WHERE organization_id=$1 AND id=$2 AND phase IN(\'exported\',\'delivered\')',[actor.organizationId,programmeId])).rows[0]
  if(!programme)throw Error('EXIT_TRANSFER_EXPORT_REQUIRED')
  institutionEncryptionPublicKey(input.recipientEncryptionPublicKey,plan.recipientEncryption.sha256)
  targetKey='exit-transfer-enrollment.'+plan.transferOperationId;sourceInstrument=input.sourceInstrument
  content=transferEnrollmentSchema.parse({schema:'ue.exit-transfer-enrollment.v1',state:'active',organizationId:actor.organizationId,programmeId,operationId:plan.transferOperationId,manifestSha256:programme.manifest_sha256,initiatedBy:actor.userId,providerPrincipalId:configured.provider.providerPrincipalId,
   recipient:{principalId:plan.recipientId,enrollmentId:randomUUID(),spkiDerBase64:ed25519(input.recipientSigningPublicKey),encryption:{algorithm:'RSA-OAEP-256',spkiDerBase64:input.recipientEncryptionPublicKey,sha256:plan.recipientEncryption.sha256}},destination:{principalId:plan.destinationId,enrollmentId:randomUUID(),spkiDerBase64:ed25519(input.destinationSigningPublicKey)},witnessId:configured.witnessKey.witnessId,witnessKeySha256:providerTransferWitnessKeyDigest(configured.witnessKey.publicKey),validFrom:Date.now(),expiresAt:Math.min(input.expiresAt,plan.expiresAt),minimumRetentionUntil:input.minimumRetentionUntil,sourceInstrument})
 }
 const version=await appendInstrumentVersion(exec,kernelDeps,{organizationId:actor.organizationId,authorUserId:actor.userId,kind:'policy',key:targetKey,content,sourceInstrument,approval:'kernel',namedApproverIds:input.namedApproverIds},entry=>persistAtomicAudit(tx,entry))
 return {programmeId,key:targetKey,versionId:version.versionId,contentSha256:instrumentContentHash(content),approvalRequestId:version.approvalRequestId,adopted:false as const}
}
