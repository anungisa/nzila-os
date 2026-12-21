import {constants,createHash,createHmac,createPublicKey,privateDecrypt,publicEncrypt,hkdfSync,timingSafeEqual,verify,type KeyObject} from 'node:crypto'
import {z} from 'zod'
import {resealExitArtifactForTransfer} from './artifact-envelope'
import {ORGANIZATION_EXPORT_PURPOSE,openPart,type StoredPart} from './organization-export'
import {readOrganizationManifest} from './organization-export-verification'
import {providerTransferObjectSetDigest,type ProviderTransferAttempt} from './provider-transfer-verification'
import {readBoundInstitutionDocumentChunk} from './institution-document-chunk'
export const INSTITUTION_CAPSULE_MAX_BYTES=1024*1024
const hash=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex')
const digest=z.string().regex(/^[a-f0-9]{64}$/),principal=z.string().min(1).max(200)
const locator=z.strictObject({objectId:z.uuid(),versionId:z.string().min(1).max(256),etag:z.string().min(3).max(256)})
export type InstitutionObjectLocator=z.infer<typeof locator>
const capsule=z.strictObject({schema:z.literal('ue.institution-key-capsule.v1'),organizationId:z.uuid(),programmeId:z.uuid(),operationId:z.uuid(),authorizationId:z.uuid(),
 recipientId:principal,destinationId:principal,recipientEncryptionSha256:digest,algorithm:z.literal('RSA-OAEP-256'),manifestSha256:digest,contentSha256:digest,wireObjectSetSha256:digest,
 manifestText:z.string().max(INSTITUTION_CAPSULE_MAX_BYTES),objects:z.array(locator).min(1).max(1024),wrappedSecret:z.string().min(200).max(2048),bindingMac:digest})
type Capsule=z.infer<typeof capsule>
const binding=(attempt:ProviderTransferAttempt)=>[attempt.organizationId,attempt.programmeId,attempt.operationId,attempt.authorizationId,attempt.manifestSha256,attempt.partCount,
 attempt.providerPrincipalId,attempt.destinationId,attempt.recipientId,attempt.initiatedBy,attempt.witnessId,attempt.witnessKeySha256,attempt.authorizedAt,attempt.expiresAt,attempt.requiredRetentionUntil]
export function institutionEncryptionPublicKey(raw:string,expectedSha256?:string){
 const der=Buffer.from(raw,'base64')
 if(der.toString('base64')!==raw)throw Error('EXIT_RECIPIENT_ENCRYPTION_KEY_INVALID')
 const key=createPublicKey({key:der,format:'der',type:'spki'}),bits=key.asymmetricKeyDetails?.modulusLength
 if(key.type!=='public'||key.asymmetricKeyType!=='rsa'||!bits||bits<2048||bits>4096||key.asymmetricKeyDetails?.publicExponent!==65537n||!key.export({format:'der',type:'spki'}).equals(der)||expectedSha256!==undefined&&hash(der)!==expectedSha256)throw Error('EXIT_RECIPIENT_ENCRYPTION_KEY_INVALID')
 return {key,sha256:hash(der),algorithm:'RSA-OAEP-256' as const,modulusBits:bits}
}
export function institutionTransportSecret(attempt:ProviderTransferAttempt,storageSecret:string){
 if(storageSecret.length<32)throw Error('EXIT_TRANSFER_STORAGE_KEY_UNAVAILABLE')
 return Buffer.from(hkdfSync('sha256',storageSecret,attempt.organizationId,JSON.stringify(['ue.institution-isolated-wire-key.v1',...binding(attempt)]),32)).toString('hex')
}
export function institutionTransportPart(part:StoredPart,attempt:ProviderTransferAttempt,storageSecret:string):StoredPart{
 const secret=institutionTransportSecret(attempt,storageSecret)
 const nonce=createHmac('sha256',secret).update(JSON.stringify(['ue.institution-wire-nonce.v1',part.id,part.sequence,part.plaintext_sha256])).digest().subarray(0,12)
 const envelope=resealExitArtifactForTransfer({version:1,nonce:part.nonce,tag:part.tag,ciphertext:Buffer.from(part.ciphertext),sha256:part.plaintext_sha256,bytes:part.plaintext_bytes},
  {organizationId:attempt.organizationId,requestId:attempt.programmeId,artifactId:part.id,userId:'organization'},storageSecret,secret,nonce,ORGANIZATION_EXPORT_PURPOSE)
 return {...part,nonce:envelope.nonce,tag:envelope.tag,ciphertext:envelope.ciphertext}
}
const mac=(value:Omit<Capsule,'bindingMac'>,secret:string)=>createHmac('sha256',secret).update(JSON.stringify(['ue.institution-capsule-authentication.v1',value.schema,value.organizationId,value.programmeId,value.operationId,value.authorizationId,value.recipientId,value.destinationId,value.recipientEncryptionSha256,value.algorithm,value.manifestSha256,value.contentSha256,value.wireObjectSetSha256,value.manifestText,value.objects.map(o=>[o.objectId,o.versionId,o.etag]),value.wrappedSecret])).digest('hex')
export function createInstitutionKeyCapsule(input:{attempt:ProviderTransferAttempt;recipientEncryptionKey:KeyObject;recipientEncryptionSha256:string;manifestText:string;contentSha256:string;wireObjectSetSha256:string;objects:InstitutionObjectLocator[]},storageSecret:string){
 const {attempt}=input,secret=institutionTransportSecret(attempt,storageSecret)
 if(hash(input.manifestText)!==attempt.manifestSha256||input.objects.length!==attempt.partCount||input.objects.some(o=>o.objectId===attempt.operationId)||new Set(input.objects.map(o=>o.objectId)).size!==input.objects.length)throw Error('EXIT_CAPSULE_EXACT_EXPORT_REQUIRED')
 const body:Omit<Capsule,'bindingMac'>={schema:'ue.institution-key-capsule.v1',organizationId:attempt.organizationId,programmeId:attempt.programmeId,operationId:attempt.operationId,authorizationId:attempt.authorizationId,recipientId:attempt.recipientId,destinationId:attempt.destinationId,recipientEncryptionSha256:input.recipientEncryptionSha256,algorithm:'RSA-OAEP-256',manifestSha256:attempt.manifestSha256,contentSha256:input.contentSha256,wireObjectSetSha256:input.wireObjectSetSha256,
  manifestText:input.manifestText,objects:input.objects,wrappedSecret:publicEncrypt({key:input.recipientEncryptionKey,oaepHash:'sha256',padding:constants.RSA_PKCS1_OAEP_PADDING},Buffer.from(secret,'utf8')).toString('base64')}
 const bytes=Buffer.from(JSON.stringify({...body,bindingMac:mac(body,secret)}))
 if(bytes.length>INSTITUTION_CAPSULE_MAX_BYTES)throw Error('EXIT_CAPSULE_BOUNDS')
 return bytes
}
export function authenticateInstitutionKeyCapsule(bytes:Uint8Array,attempt:ProviderTransferAttempt,secret:string,recipientEncryptionSha256:string){
 if(bytes.byteLength<1||bytes.byteLength>INSTITUTION_CAPSULE_MAX_BYTES)throw Error('EXIT_CAPSULE_BOUNDS')
 const parsed=capsule.parse(JSON.parse(Buffer.from(bytes).toString('utf8'))),{bindingMac,...body}=parsed
 if(parsed.organizationId!==attempt.organizationId||parsed.programmeId!==attempt.programmeId||parsed.operationId!==attempt.operationId||parsed.authorizationId!==attempt.authorizationId||parsed.recipientId!==attempt.recipientId||parsed.destinationId!==attempt.destinationId||parsed.recipientEncryptionSha256!==recipientEncryptionSha256||parsed.manifestSha256!==attempt.manifestSha256||hash(parsed.manifestText)!==attempt.manifestSha256||parsed.objects.length!==attempt.partCount||new Set(parsed.objects.map(o=>o.objectId)).size!==parsed.objects.length||!timingSafeEqual(Buffer.from(bindingMac,'hex'),Buffer.from(mac(body,secret),'hex')))throw Error('EXIT_CAPSULE_BINDING_INVALID')
 return parsed
}
/** Recipient-side utility: only its independently enrolled private RSA key can
 * unwrap this one attempt. Neither an organization storage key nor other
 * programme keys are in the capsule.
 */
export function openInstitutionKeyCapsule(bytes:Uint8Array,attempt:ProviderTransferAttempt,recipientPrivateKey:KeyObject){
 if(bytes.byteLength>INSTITUTION_CAPSULE_MAX_BYTES)throw Error('EXIT_CAPSULE_BOUNDS')
 const raw=capsule.parse(JSON.parse(Buffer.from(bytes).toString('utf8')))
 const key=privateDecrypt({key:recipientPrivateKey,oaepHash:'sha256',padding:constants.RSA_PKCS1_OAEP_PADDING},Buffer.from(raw.wrappedSecret,'base64'))
 try{
  const secret=key.toString('utf8'),publicDigest=hash(createPublicKey(recipientPrivateKey).export({format:'der',type:'spki'}))
  if(!/^[a-f0-9]{64}$/.test(secret))throw Error('EXIT_CAPSULE_SECRET_INVALID')
  return {capsule:authenticateInstitutionKeyCapsule(bytes,attempt,secret,publicDigest),secret}
 }finally{key.fill(0)}
}
export const institutionKeyConfirmationSchema=z.strictObject({observedAt:z.int().positive(),capsule:locator.extend({sha256:digest,bytes:z.int().min(1).max(INSTITUTION_CAPSULE_MAX_BYTES)}),
 recipientMac:digest,recipientSignature:z.string().regex(/^[a-f0-9]{128}$/),witnessSignature:z.string().regex(/^[a-f0-9]{128}$/)})
export type InstitutionKeyConfirmation=z.infer<typeof institutionKeyConfirmationSchema>
export function institutionKeyConfirmationMessage(attempt:ProviderTransferAttempt,capsuleCommit:InstitutionKeyConfirmation['capsule'],wireObjectSetSha256:string,contentSha256:string,observedAt:number,role:'recipient'|'witness'){
 return Buffer.from(JSON.stringify(['ue.institution-usable-transfer.v1',role,...binding(attempt),capsuleCommit.objectId,capsuleCommit.versionId,capsuleCommit.etag,capsuleCommit.sha256,capsuleCommit.bytes,wireObjectSetSha256,contentSha256,observedAt]))
}
export function institutionKeyConfirmationMac(attempt:ProviderTransferAttempt,commit:InstitutionKeyConfirmation['capsule'],wireObjectSetSha256:string,contentSha256:string,observedAt:number,secret:string){
 return createHmac('sha256',secret).update(institutionKeyConfirmationMessage(attempt,commit,wireObjectSetSha256,contentSha256,observedAt,'recipient')).digest('hex')
}
export function verifyInstitutionKeyConfirmation(input:{proof:unknown;attempt:ProviderTransferAttempt;wireObjectSetSha256:string;contentSha256:string;secret:string;recipientKey:KeyObject;witnessKey:KeyObject}){
 const parsed=institutionKeyConfirmationSchema.safeParse(input.proof),now=Date.now()
 if(!parsed.success)return null
 const proof=parsed.data,{attempt}=input
 if(proof.capsule.objectId!==attempt.operationId||proof.observedAt<attempt.authorizedAt||proof.observedAt>now||now-proof.observedAt>60000||now>=attempt.expiresAt)return null
 const expected=institutionKeyConfirmationMac(attempt,proof.capsule,input.wireObjectSetSha256,input.contentSha256,proof.observedAt,input.secret)
 if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(proof.recipientMac,'hex'))||!verify(null,institutionKeyConfirmationMessage(attempt,proof.capsule,input.wireObjectSetSha256,input.contentSha256,proof.observedAt,'recipient'),input.recipientKey,Buffer.from(proof.recipientSignature,'hex'))||!verify(null,institutionKeyConfirmationMessage(attempt,proof.capsule,input.wireObjectSetSha256,input.contentSha256,proof.observedAt,'witness'),input.witnessKey,Buffer.from(proof.witnessSignature,'hex')))return null
 return proof
}
export const usableInstitutionObjectSetDigest=(wireSet:string,capsuleSha256:string)=>hash(JSON.stringify(['ue.institution-usable-object-set.v1',wireSet,capsuleSha256]))

/** Recipient-side bounded reader. Callers stage each authenticated plaintext and
 * publish it only after this method returns: the final aggregate binds every
 * ordered part to the exact manifest and the witnessed immutable object set.
 */
export async function readInstitutionRecipientExport(input:{capsuleBytes:Uint8Array;attempt:ProviderTransferAttempt;recipientPrivateKey:KeyObject;
 readObject:(object:InstitutionObjectLocator,maxBytes:number)=>Promise<Uint8Array>;
 stagePart:(part:{sequence:number;relation:string;plaintext:Buffer})=>Promise<void>}){
 const {capsule,secret}=openInstitutionKeyCapsule(input.capsuleBytes,input.attempt,input.recipientPrivateKey)
 const manifest=readOrganizationManifest(JSON.parse(capsule.manifestText),{organizationId:input.attempt.organizationId,programmeId:input.attempt.programmeId,partCount:input.attempt.partCount})
 if(!manifest)throw Error('EXIT_RECIPIENT_MANIFEST_INVALID')
 const content=createHash('sha256'),objects=[] as (InstitutionObjectLocator&{sha256:string;bytes:number})[],documents=new Map<string,{hash:ReturnType<typeof createHash>;bytes:number;chunks:number}>()
 for(const [index,descriptor] of manifest.parts.entries()){
  const object=capsule.objects[index],wire=Buffer.from(await input.readObject(object,descriptor.bytes+29))
  if(wire.length!==descriptor.bytes+29||wire[0]!==1)throw Error('EXIT_RECIPIENT_WIRE_BOUNDS')
  const part:StoredPart={id:object.objectId,sequence:descriptor.sequence,relation:descriptor.relation,row_count:descriptor.rows,nonce:wire.subarray(1,13).toString('hex'),tag:wire.subarray(13,29).toString('hex'),ciphertext:wire.subarray(29),plaintext_sha256:descriptor.sha256,plaintext_bytes:descriptor.bytes}
  const plaintext=openPart(input.attempt.organizationId,input.attempt.programmeId,part,secret)
  content.update(plaintext);objects.push({...object,sha256:hash(wire),bytes:wire.length})
  try{
  if(descriptor.relation.startsWith('institution-document:')){
   const lines=plaintext.toString('utf8').trim().split('\n'),raw=JSON.parse(lines[0]),generation=manifest.attachments.generations?.find(document=>document.documentId===raw.documentId&&document.versionId===raw.versionId)
   if(lines.length!==1||!generation)throw Error('EXIT_RECIPIENT_DOCUMENT_MANIFEST_INVALID')
   const {chunk,bytes}=readBoundInstitutionDocumentChunk(raw,input.attempt,{...generation,totalBytes:generation.bytes},descriptor.relation),prior=documents.get(generation.versionId)??{hash:createHash('sha256'),bytes:0,chunks:0}
   try{
    if(chunk.offset!==prior.bytes)throw Error('EXIT_RECIPIENT_DOCUMENT_ORDER_INVALID')
    prior.hash.update(bytes);prior.bytes+=bytes.length;prior.chunks++;documents.set(generation.versionId,prior)
   }finally{bytes.fill(0)}
  }
  await input.stagePart({sequence:descriptor.sequence,relation:descriptor.relation,plaintext})
  }finally{plaintext.fill(0)}
 }
 for(const generation of manifest.attachments.generations??[]){const observed=documents.get(generation.versionId);if(!observed||observed.bytes!==generation.bytes||observed.chunks!==generation.chunkCount||observed.hash.digest('hex')!==generation.contentSha256)throw Error('EXIT_RECIPIENT_DOCUMENT_AGGREGATE_INVALID')}
 if(content.digest('hex')!==capsule.contentSha256||providerTransferObjectSetDigest(objects)!==capsule.wireObjectSetSha256)throw Error('EXIT_RECIPIENT_AGGREGATE_INVALID')
 return {partsVerified:objects.length,manifestSha256:capsule.manifestSha256,contentSha256:capsule.contentSha256,wireObjectSetSha256:capsule.wireObjectSetSha256,organizationComplete:false as const}
}
