import {createHash} from 'node:crypto'
import {institutionDocumentChunkSchema,INSTITUTION_DOCUMENT_CHUNK_BYTES,type InstitutionDocumentRule} from './institution-document-custody-contract'
type Generation={documentId:string;versionId:string;sourceSha256:string;custodySha256:string;contentSha256:string;informationClass:InstitutionDocumentRule['informationClass'];totalBytes:number}
/** Shared server/recipient protocol check. Parsing or an authenticated container
 * alone cannot substitute for the exact adopted/manifest generation binding.
 */
export function readBoundInstitutionDocumentChunk(value:unknown,binding:{organizationId:string;programmeId:string;recipientId:string;destinationId:string;classificationVersionId?:string;classificationSha256?:string},generation:Generation,relation:string){
 const chunk=institutionDocumentChunkSchema.parse(value),bytes=Buffer.from(chunk.content,'base64')
 if(chunk.organizationId!==binding.organizationId||chunk.programmeId!==binding.programmeId||chunk.recipientId!==binding.recipientId||chunk.destinationId!==binding.destinationId
  ||binding.classificationVersionId!==undefined&&chunk.classificationVersionId!==binding.classificationVersionId||binding.classificationSha256!==undefined&&chunk.classificationSha256!==binding.classificationSha256
  ||chunk.documentId!==generation.documentId||chunk.versionId!==generation.versionId||chunk.sourceSha256!==generation.sourceSha256||chunk.custodySha256!==generation.custodySha256||chunk.contentSha256!==generation.contentSha256||chunk.totalBytes!==generation.totalBytes||chunk.informationClass!==generation.informationClass
  ||chunk.offset%INSTITUTION_DOCUMENT_CHUNK_BYTES!==0||chunk.offset>=chunk.totalBytes||chunk.bytes!==Math.min(INSTITUTION_DOCUMENT_CHUNK_BYTES,chunk.totalBytes-chunk.offset)||bytes.length!==chunk.bytes||bytes.toString('base64')!==chunk.content||createHash('sha256').update(bytes).digest('hex')!==chunk.chunkSha256
  ||relation!==`institution-document:${chunk.documentId}:${chunk.versionId}:${chunk.offset}`){bytes.fill(0);throw Error('EXIT_DOCUMENT_CHUNK_BINDING_INVALID')}
 return {chunk,bytes}
}
