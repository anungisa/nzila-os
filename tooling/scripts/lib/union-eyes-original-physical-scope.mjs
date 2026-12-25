/** Immutable ORIGINAL source identities only. No target, current plan, SQL executor or eager artifact read. */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
export const ORIGINAL_CATALOGUE_FILE_SHA256='eea17405f39d8e2ff7ff617b27bbfbd6a9b0ead2df64949a6dde45274a1c1bbb'
export const ORIGINAL_CATALOGUE_OBJECTS_SHA256='2d99241cd3bca01cd628ef2adbfc986e2cba876ae7444e3e7afd3bcd7ae47582'
export const ORIGINAL_PHYSICAL_SCOPE_SHA256='30baac6dc1eadb53ca3985457ae1c612f585d0e4dc81ecd53707a49a2f0de473'
export const ORIGINAL_PHYSICAL_IDENTITIES_SHA256='5e3f7afd68d0ff21b8ab31592a5611896b3639719c759837a73dfd413111c331'
export const ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256='c7dee8b0ff610e93f7cddb52e7478c8b240218b2abdd614a9bc2dff3291cf6a9'
const publishedPublicSha256='9628f2db1f176a8f73344d195e3d309ec4e4d25d2e53d7ec53dec38d9fba6c39'
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function originalPhysicalPredecessorScope(catalogue){
 assert.equal(sha(catalogue),ORIGINAL_CATALOGUE_OBJECTS_SHA256,'IMMUTABLE_ORIGINAL_SOURCE_CATALOGUE_REQUIRED')
 assert.ok(Array.isArray(catalogue),'IMMUTABLE_ORIGINAL_SOURCE_CATALOGUE_REQUIRED')
 const physical=catalogue.filter(row=>row.kind==='relation'&&['r','p'].includes(row.definition.kind))
 const scope=physical.map(row=>row.id).sort()
 assert.ok(scope.every(id=>/^(public|user_management)\.[a-z_][a-z0-9_]*$/.test(id)),'ORIGINAL_PHYSICAL_SOURCE_NAMESPACE_REQUIRED')
 assert.equal(sha(scope),ORIGINAL_PHYSICAL_SCOPE_SHA256,'COMPLETE_ORIGINAL_PHYSICAL_SCOPE_REQUIRED')
 return scope
}

export function assertOriginalPhysicalGeometryIdentity(scope,tables){
 assert.ok(Array.isArray(scope)&&Array.isArray(tables),'COMPLETE_ORIGINAL_PHYSICAL_SCOPE_REQUIRED')
 assert.equal(sha(scope),ORIGINAL_PHYSICAL_SCOPE_SHA256,'COMPLETE_ORIGINAL_PHYSICAL_SCOPE_REQUIRED')
 const identities=tables.map(row=>({id:row.schema+'.'+row.table,kind:row.kind}))
 assert.equal(sha(identities),ORIGINAL_PHYSICAL_IDENTITIES_SHA256,'COMPLETE_ORIGINAL_PHYSICAL_IDENTITIES_REQUIRED')
 return {totalTables:scope.length,originalPublicTables:scope.filter(id=>id.startsWith('public.')).length,
  originalAuthTables:scope.filter(id=>id.startsWith('user_management.')).length}
}

export function assertOriginalPhysicalSourceReceipt(receipt,geometry){
 const counts=assertOriginalPhysicalGeometryIdentity(geometry.scope,geometry.tables)
 assert.equal(geometry.construction?.schema,'UE_ACTUAL_ORIGINAL_SOURCE_COMPLETE_PREDECESSOR/2','FULL_ORIGINAL_SOURCE_CONSTRUCTION_REQUIRED')
 assert.equal(geometry.construction.archivedCatalogSha256,ORIGINAL_CATALOGUE_FILE_SHA256,'IMMUTABLE_ORIGINAL_SOURCE_CATALOGUE_REQUIRED')
 assert.equal(geometry.construction.originalPhysicalScopeSha256,ORIGINAL_PHYSICAL_SCOPE_SHA256,'FULL_ORIGINAL_SOURCE_CONSTRUCTION_REQUIRED')
 assert.equal(geometry.construction.originalPhysicalIdentitiesSha256,ORIGINAL_PHYSICAL_IDENTITIES_SHA256,'FULL_ORIGINAL_SOURCE_CONSTRUCTION_REQUIRED')
 assert.equal(geometry.construction.originalPhysicalTables,counts.totalTables,'FULL_ORIGINAL_SOURCE_CONSTRUCTION_REQUIRED')
 assert.equal(receipt.schema,'UE_ACTUAL_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING/2','FULL_ORIGINAL_SOURCE_RECEIPT_REQUIRED')
 assert.equal(geometry.querySha256,ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256,'EXACT_ORIGINAL_PHYSICAL_QUERY_REQUIRED')
 assert.equal(receipt.combinedQuerySha256,ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256,'EXACT_ORIGINAL_PHYSICAL_QUERY_REQUIRED')
 assert.equal(receipt.originalPublicArtifactSha256,publishedPublicSha256,'IMMUTABLE_PUBLIC_PREDECESSOR_REQUIRED')
 assert.equal(receipt.publishedPublicTables,96,'IMMUTABLE_PUBLIC_PREDECESSOR_REQUIRED')
 for(const key of ['totalTables','originalPublicTables','originalAuthTables'])assert.equal(receipt[key],counts[key],'FULL_ORIGINAL_SOURCE_RECEIPT_COUNTS_REQUIRED')
 assert.equal(receipt.originalPhysicalScopeSha256,ORIGINAL_PHYSICAL_SCOPE_SHA256,'FULL_ORIGINAL_SOURCE_RECEIPT_SCOPE_REQUIRED')
 assert.equal(receipt.originalPhysicalIdentitiesSha256,ORIGINAL_PHYSICAL_IDENTITIES_SHA256,'FULL_ORIGINAL_SOURCE_RECEIPT_IDENTITIES_REQUIRED')
 assert.equal(receipt.restoredLedgerRows,40,'EXACT_ORIGINAL_LEDGER_REQUIRED')
 return counts
}
