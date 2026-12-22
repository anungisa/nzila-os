/** Additive original-source predecessor. The published public preimage stays
 * immutable; auth geometry must come from a separate actual original restore. */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {nativePostgres16Image} from '../../../apps/union-eyes/scripts/bootstrap-v2/native-postgres-image'
import {tableGeometryCatalogQuery,tableGeometryViolations,type IndependentPredecessorGeometry,type ManagedGeometrySourceInputs,type TableGeometry} from './union-eyes-table-geometry'
import {ORIGINAL_CATALOGUE_FILE_SHA256,ORIGINAL_PHYSICAL_SCOPE_SHA256,ORIGINAL_PHYSICAL_IDENTITIES_SHA256,ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256,assertOriginalPhysicalGeometryIdentity} from './union-eyes-original-physical-scope.mjs'
export const COMPLETE_PREDECESSOR_GEOMETRY_SOURCE_PATH='apps/union-eyes/db/auth/managed-complete-predecessor-table-geometry-contract.json'
export const ORIGINAL_PUBLIC_PREDECESSOR_SHA256='9628f2db1f176a8f73344d195e3d309ec4e4d25d2e53d7ec53dec38d9fba6c39'
/** Exact already-published predecessor metadata-read prefix; no current DDL. */
export const ORIGINAL_METADATA_READ_PREFIX_SQL='GRANT USAGE ON SCHEMA "drizzle" TO "ue_v2_owner";\nGRANT SELECT ("id","hash","created_at") ON TABLE "drizzle"."__drizzle_migrations" TO "ue_v2_owner";'
export const ORIGINAL_AUTH_PREDECESSOR_SCOPE=Object.freeze(['auth_audit_log','invites','magic_links','mfa_challenges','mfa_totp','oauth_providers','org_auth_policies','organization_users','password_reset_tokens','user_sessions','users'].map(table=>'user_management.'+table).sort())
const sha=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex')
export interface CompletePredecessorConstruction {
 schema:'UE_ACTUAL_ORIGINAL_SOURCE_COMPLETE_PREDECESSOR/2'
 classification:'ORIGINAL_SOURCE_CONSTRUCTION_ONLY_NOT_QUALIFICATION'
 originalPublicArtifactSha256:string
 originalPublicQuerySha256:string
 originalPublicRowsSha256:string
 originalPhysicalScopeSha256:string
 originalPhysicalIdentitiesSha256:string
 originalPhysicalTables:number
 image:string
 originalApplicationSourceSha:'6a60c95c9de17e9343e0414bb51766afbc190054'
 archivedCatalogSha256:string
 archivedSourceCatalogProofSha256:string
 originalMetadataFileSha256:string
 originalBootstrapSha256:string
 originalLedgerSha256:string
 originalLedgerRows:40
 businessRecordsRestored:false
 currentSourceDdlExecuted:false
 nativeQualificationClaimed:false
 servedQualificationClaimed:false
 providerQualificationClaimed:false
 acceptance:'NOT_ASSERTED'
}
export interface CompleteIndependentPredecessorGeometry extends IndependentPredecessorGeometry {construction:CompletePredecessorConstruction}
export function originalPublicPredecessor(bytes:string|Buffer){
 assert.equal(sha(bytes),ORIGINAL_PUBLIC_PREDECESSOR_SHA256,'IMMUTABLE_PUBLISHED_PUBLIC_PREDECESSOR_REQUIRED')
 const value=JSON.parse(bytes.toString()) as IndependentPredecessorGeometry
 assert.equal(value.version,'UE_INDEPENDENT_PREDECESSOR_TABLE_GEOMETRY_PG16/1');assert.equal(value.postgresMajor,16)
 assert.equal(value.scope.length,96);assert.ok(value.scope.every(name=>/^public\.[a-z_][a-z0-9_]*$/.test(name)))
 assert.equal(sha(tableGeometryCatalogQuery(value.scope)),value.querySha256,'ORIGINAL_PUBLIC_QUERY_BYTES_REQUIRED')
 assert.equal(tableGeometryViolations(value.tables,value.tables,value.scope).length,0)
 assert.equal(sha(ORIGINAL_METADATA_READ_PREFIX_SQL),value.managedMetadataSource?.prefixSqlSha256,'EXACT_PUBLISHED_METADATA_READ_PREFIX_REQUIRED')
 return value
}
/** A source artifact cannot substitute fresh-current rows for old auth tables. */
export function assertCompletePredecessorGeometry(value:CompleteIndependentPredecessorGeometry,publicBytes:string|Buffer,requiredScope:readonly string[]=[]){
 const original=originalPublicPredecessor(publicBytes),scope=value.scope
 assert.ok(requiredScope.every(name=>/^(public|user_management)\.[a-z_][a-z0-9_]*$/.test(name)),'QUALIFIED_ORIGINAL_SOURCE_SCOPE_REQUIRED')
 const counts=assertOriginalPhysicalGeometryIdentity(scope,value.tables)
 for(const key of ['version','postgresMajor','sourceBaselineManifestSha256','sourcePlanDigest','schemaSqlSha256','restoreSqlSha256'] as const)
  assert.equal(value[key],original[key],'EXACT_ORIGINAL_PREDECESSOR_PROVENANCE_REQUIRED')
 assert.ok(requiredScope.filter(name=>name.startsWith('user_management.')).every(name=>scope.includes(name)),'REQUESTED_AUTH_SCOPE_OUTSIDE_ORIGINAL_SOURCE')
 assert.equal(value.querySha256,sha(tableGeometryCatalogQuery(scope)),'ACTUAL_COMBINED_ORIGINAL_QUERY_REQUIRED')
 assert.equal(value.querySha256,ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256,'EXACT_ORIGINAL_PHYSICAL_QUERY_REQUIRED')
 assert.equal(tableGeometryViolations(value.tables,value.tables,scope).length,0,'COMPLETE_ORIGINAL_TABLE_POPULATION_REQUIRED')
 assert.deepEqual(value.tables.filter(row=>original.scope.includes(row.schema+'.'+row.table)),original.tables,'IMMUTABLE_PUBLIC_PREDECESSOR_ROWS_REQUIRED')
 assert.deepEqual(scope.filter(name=>name.startsWith('user_management.')),[...ORIGINAL_AUTH_PREDECESSOR_SCOPE],'EXACT_ORIGINAL_AUTH_SCOPE_REQUIRED')
 assert.deepEqual(value.managedMetadataSource,original.managedMetadataSource,'EXACT_ORIGINAL_METADATA_SOURCE_REQUIRED')
 const c=value.construction
 assert.ok(c&&c.schema==='UE_ACTUAL_ORIGINAL_SOURCE_COMPLETE_PREDECESSOR/2'&&c.classification==='ORIGINAL_SOURCE_CONSTRUCTION_ONLY_NOT_QUALIFICATION')
 assert.equal(c.originalPublicArtifactSha256,ORIGINAL_PUBLIC_PREDECESSOR_SHA256)
 assert.equal(c.originalPublicQuerySha256,original.querySha256);assert.equal(c.originalPublicRowsSha256,sha(JSON.stringify(original.tables)))
 assert.equal(c.image,nativePostgres16Image('x64'));assert.equal(c.originalApplicationSourceSha,'6a60c95c9de17e9343e0414bb51766afbc190054')
 assert.equal(c.archivedCatalogSha256,ORIGINAL_CATALOGUE_FILE_SHA256)
 assert.equal(c.originalPhysicalScopeSha256,ORIGINAL_PHYSICAL_SCOPE_SHA256)
 assert.equal(c.originalPhysicalIdentitiesSha256,ORIGINAL_PHYSICAL_IDENTITIES_SHA256)
 assert.equal(c.originalPhysicalTables,counts.totalTables)
 assert.equal(c.originalMetadataFileSha256,'b2b68ee7233be6c3ea1b268c457731b8493e9a09e02d6258f74a8244b4f155c6')
 assert.equal(c.originalBootstrapSha256,'89dc4e1f31622b387b674cb2325c595592e347261811f4cd63dc77cab4fcc772')
 for(const key of ['archivedCatalogSha256','archivedSourceCatalogProofSha256','originalMetadataFileSha256','originalBootstrapSha256','originalLedgerSha256'] as const)assert.match(c[key],/^[a-f0-9]{64}$/)
 assert.equal(c.originalLedgerRows,40)
 for(const key of ['businessRecordsRestored','currentSourceDdlExecuted','nativeQualificationClaimed','servedQualificationClaimed','providerQualificationClaimed'] as const)assert.equal(c[key],false)
 assert.equal(c.acceptance,'NOT_ASSERTED')
 return value
}
/** Called only after the author reobserves the full original restored source.
 * Every published public row must match; no per-table fallback is allowed. */
export function mergeCompletePredecessorGeometry(publicBytes:string|Buffer,observed:readonly TableGeometry[],construction:CompletePredecessorConstruction){
 const original=originalPublicPredecessor(publicBytes),scope=observed.map(row=>row.schema+'.'+row.table)
 assertOriginalPhysicalGeometryIdentity(scope,observed)
 assert.equal(tableGeometryViolations(observed,observed,scope).length,0,'ACTUAL_COMPLETE_ORIGINAL_GEOMETRY_REQUIRED')
 assert.ok(isDeepStrictEqual(observed.filter(row=>original.scope.includes(row.schema+'.'+row.table)),original.tables),'REOBSERVED_ORIGINAL_PUBLIC_GEOMETRY_DRIFT')
 const complete:CompleteIndependentPredecessorGeometry={...original,scope,querySha256:sha(tableGeometryCatalogQuery(scope)),
  tables:structuredClone([...observed]),construction}
 return assertCompletePredecessorGeometry(complete,publicBytes)
}


export type CompleteManagedGeometrySourceInputs=ManagedGeometrySourceInputs&{originalPublicArtifactBytes?:string;originalPublicArtifactSha256?:string}
export function assertManagedPredecessorForScope(inputs:CompleteManagedGeometrySourceInputs,scope:readonly string[]){
 const predecessorBytes=JSON.stringify(inputs.predecessor,null,2)+'\n'
 if(sha(predecessorBytes)===ORIGINAL_PUBLIC_PREDECESSOR_SHA256){
  const original=originalPublicPredecessor(predecessorBytes)
  if(scope.every(name=>original.scope.includes(name)))return
  throw Error('COMMITTED_COMPLETE_ORIGINAL_PREDECESSOR_REQUIRED')
 }
 assert.ok(inputs.originalPublicArtifactBytes,'COMMITTED_ORIGINAL_PUBLIC_PREDECESSOR_REQUIRED')
 assert.equal(inputs.originalPublicArtifactSha256,ORIGINAL_PUBLIC_PREDECESSOR_SHA256)
 assert.equal(sha(inputs.originalPublicArtifactBytes),inputs.originalPublicArtifactSha256)
 assert.equal(inputs.predecessorSha256,sha(JSON.stringify(inputs.predecessor,null,2)+'\n'),'EXACT_COMPLETE_PREDECESSOR_BYTES_REQUIRED')
 assertCompletePredecessorGeometry(inputs.predecessor as CompleteIndependentPredecessorGeometry,inputs.originalPublicArtifactBytes,scope)
}
/** Committed source bytes only. An auth-inclusive request never falls back to
 * the incomplete old public profile or to a fresh-current table. */
export function selectCompletePredecessorSource(publicBytes:string,completeBytes:string|undefined,scope:readonly string[]){
 const original=originalPublicPredecessor(publicBytes)
 assert.ok(scope.every(name=>/^(public|user_management)\.[a-z_][a-z0-9_]*$/.test(name)),'QUALIFIED_ORIGINAL_SOURCE_SCOPE_REQUIRED')
 if(scope.every(name=>original.scope.includes(name)))return {artifact:original,bytes:publicBytes,sha256:sha(publicBytes)}
 assert.ok(completeBytes,'COMMITTED_COMPLETE_ORIGINAL_PREDECESSOR_REQUIRED')
 const artifact=assertCompletePredecessorGeometry(JSON.parse(completeBytes) as CompleteIndependentPredecessorGeometry,publicBytes,scope)
 return {artifact,bytes:completeBytes,sha256:sha(completeBytes)}
}

export const ORIGINAL_SOURCE_AUTHORING_STAGES=Object.freeze(['create-owned-container','connect-bootstrap','create-managed-operator','create-original-database','restore-original-roles','restore-original-schema','restore-original-bootstrap','create-original-logins','archived-source-catalogue','qualify-original-catalogue','restore-original-ledger','restore-fixed-metadata-read-prefix','reobserve-public-geometry','construct-complete-geometry','recheck-source-bindings','publish-source-artifact','owned-cleanup'] as const)
export type OriginalSourceAuthoringStage=typeof ORIGINAL_SOURCE_AUTHORING_STAGES[number]
/** Static phase and bounded server identifier fields only. Never messages,
 * queries, params, stack, config or the underlying error object. */
export function originalSourceFailureDiagnostic(stage:OriginalSourceAuthoringStage,error:unknown,secrets:readonly string[]){
 assert.ok(ORIGINAL_SOURCE_AUTHORING_STAGES.includes(stage))
 const value=error&&typeof error==='object'?error as Record<string,unknown>:{}
 const field=(name:string,pattern:RegExp,limit:number)=>{
  const raw=value[name]
  return typeof raw==='string'&&raw.length<=limit&&pattern.test(raw)&&!secrets.some(secret=>secret&&raw.toLowerCase().includes(secret.toLowerCase()))?raw:undefined
 }
 return {stage,errorCode:field('code',/^(?:[A-Z0-9]{5}|ERR_[A-Z0-9_]+)$/,96),
  serverSchema:field('schema',/^[a-z_][a-z0-9_]*$/,63),serverTable:field('table',/^[a-z_][a-z0-9_]*$/,63),serverConstraint:field('constraint',/^[a-z_][a-z0-9_]*$/,63)}
}
