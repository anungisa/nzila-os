/** Validator inputs only. Unobserved column/index metadata is synthetic and is
 * never written as a source artifact or counted as original PostgreSQL evidence. */
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {nativePostgres16Image} from '../../../scripts/bootstrap-v2/native-postgres-image'
import type {TableGeometry} from '../../../../../tooling/scripts/lib/union-eyes-table-geometry'
import {ORIGINAL_CATALOGUE_FILE_SHA256,ORIGINAL_PHYSICAL_SCOPE_SHA256,ORIGINAL_PHYSICAL_IDENTITIES_SHA256,originalPhysicalPredecessorScope} from '../../../../../tooling/scripts/lib/union-eyes-original-physical-scope.mjs'
import {ORIGINAL_PUBLIC_PREDECESSOR_SHA256,originalPublicPredecessor,mergeCompletePredecessorGeometry,type CompletePredecessorConstruction} from '../../../../../tooling/scripts/lib/union-eyes-complete-predecessor-geometry'
const sha=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex')
export const originalPublicValidatorBytes=readFileSync(new URL('../../auth/managed-predecessor-table-geometry-contract.json',import.meta.url),'utf8')
const original=originalPublicPredecessor(originalPublicValidatorBytes)
const archive=fileURLToPath(new URL('../../../../../tooling/fixtures/union-eyes/v2-source-baseline-6a60c95c9d/source-inputs.zip',import.meta.url))
if(sha(readFileSync(archive))!=='66a3e5838541e3eb71a0fff796d6e34ff20c2faaf5c4fc026467463b53b6a422')throw Error('IMMUTABLE_ORIGINAL_SOURCE_ARCHIVE_REQUIRED')
const catalogueBytes=execFileSync('python3',['-I','-S','-c','import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); n=sys.argv[2]; assert z.namelist().count(n)==1; sys.stdout.buffer.write(z.read(n))',archive,'assets/expected-catalog.json'],{maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']})
if(sha(catalogueBytes)!==ORIGINAL_CATALOGUE_FILE_SHA256)throw Error('IMMUTABLE_ORIGINAL_SOURCE_CATALOGUE_REQUIRED')
export const originalValidatorCatalogue=JSON.parse(catalogueBytes.toString())
export const originalValidatorPhysicalScope=originalPhysicalPredecessorScope(originalValidatorCatalogue)
export function originalPredecessorValidatorFixture(){
 const published=new Map(original.tables.map(row=>[row.schema+'.'+row.table,row]))
 const rows:TableGeometry[]=originalValidatorPhysicalScope.map(id=>{
  const known=published.get(id);if(known)return structuredClone(known)
  const [schema,table]=id.split('.');return {...structuredClone(original.tables[0]),schema,table,kind:'r'}
 })
 const construction:CompletePredecessorConstruction={schema:'UE_ACTUAL_ORIGINAL_SOURCE_COMPLETE_PREDECESSOR/2',classification:'ORIGINAL_SOURCE_CONSTRUCTION_ONLY_NOT_QUALIFICATION',
  originalPublicArtifactSha256:ORIGINAL_PUBLIC_PREDECESSOR_SHA256,originalPublicQuerySha256:original.querySha256,originalPublicRowsSha256:sha(JSON.stringify(original.tables)),
  originalPhysicalScopeSha256:ORIGINAL_PHYSICAL_SCOPE_SHA256,originalPhysicalIdentitiesSha256:ORIGINAL_PHYSICAL_IDENTITIES_SHA256,originalPhysicalTables:rows.length,
  image:nativePostgres16Image('x64'),originalApplicationSourceSha:'6a60c95c9de17e9343e0414bb51766afbc190054',archivedCatalogSha256:ORIGINAL_CATALOGUE_FILE_SHA256,
  archivedSourceCatalogProofSha256:'a'.repeat(64),originalMetadataFileSha256:'b2b68ee7233be6c3ea1b268c457731b8493e9a09e02d6258f74a8244b4f155c6',originalBootstrapSha256:'89dc4e1f31622b387b674cb2325c595592e347261811f4cd63dc77cab4fcc772',originalLedgerSha256:'b'.repeat(64),originalLedgerRows:40,
  businessRecordsRestored:false,currentSourceDdlExecuted:false,nativeQualificationClaimed:false,servedQualificationClaimed:false,providerQualificationClaimed:false,acceptance:'NOT_ASSERTED'}
 return {rows,construction,complete:mergeCompletePredecessorGeometry(originalPublicValidatorBytes,rows,construction)}
}
