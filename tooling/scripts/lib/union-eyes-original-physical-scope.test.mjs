/** Real committed SOURCE identity/receipt controls, not PostgreSQL geometry execution. */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'
import test from 'node:test'
import {ORIGINAL_CATALOGUE_FILE_SHA256,ORIGINAL_PHYSICAL_SCOPE_SHA256,ORIGINAL_PHYSICAL_IDENTITIES_SHA256,ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256,
 originalPhysicalPredecessorScope,assertOriginalPhysicalGeometryIdentity,assertOriginalPhysicalSourceReceipt} from './union-eyes-original-physical-scope.mjs'
const sha=value=>createHash('sha256').update(value).digest('hex')
const archive=fileURLToPath(new URL('../../fixtures/union-eyes/v2-source-baseline-6a60c95c9d/source-inputs.zip',import.meta.url))
assert.equal(sha(readFileSync(archive)),'66a3e5838541e3eb71a0fff796d6e34ff20c2faaf5c4fc026467463b53b6a422')
const catalogueBytes=execFileSync('python3',['-I','-S','-c','import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); n=sys.argv[2]; assert z.namelist().count(n)==1; sys.stdout.buffer.write(z.read(n))',archive,'assets/expected-catalog.json'],{maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']})
assert.equal(sha(catalogueBytes),ORIGINAL_CATALOGUE_FILE_SHA256)
const catalogue=JSON.parse(catalogueBytes.toString()),scope=originalPhysicalPredecessorScope(catalogue)
const byId=new Map(catalogue.filter(row=>row.kind==='relation').map(row=>[row.id,row.definition.kind]))
// Only source identifiers/kinds are represented here, no synthetic full table geometry.
const tables=scope.map(id=>({schema:id.split('.')[0],table:id.split('.')[1],kind:byId.get(id)}))

test('immutable original catalogue derives784 physical tables and excludes all19 standalone sequences',()=>{
 assert.deepEqual(assertOriginalPhysicalGeometryIdentity(scope,tables),{totalTables:784,originalPublicTables:773,originalAuthTables:11})
 assert.ok(scope.includes('public.ab_tests'))
 const relations=catalogue.filter(row=>row.kind==='relation'),sequences=relations.filter(row=>row.definition.kind==='S')
 assert.equal(relations.length,803);assert.equal(sequences.length,19)
 for(const row of sequences)assert.ok(!scope.includes(row.id))
 assert.equal(sha(JSON.stringify(scope)),ORIGINAL_PHYSICAL_SCOPE_SHA256)
})

test('mutable catalogue, a current projection and forged definitions cannot author the original scope',()=>{
 for(const mutate of [value=>value.pop(),value=>value.push(value[0]),value=>{value.find(row=>row.kind==='relation').definition.kind='v'},value=>{value.find(row=>row.id==='public.ab_tests').definition.owner='forged_owner'}]){
  const changed=structuredClone(catalogue);mutate(changed);assert.throws(()=>originalPhysicalPredecessorScope(changed),/IMMUTABLE_ORIGINAL_SOURCE_CATALOGUE_REQUIRED/)
 }
 assert.throws(()=>originalPhysicalPredecessorScope(tables),/IMMUTABLE_ORIGINAL_SOURCE_CATALOGUE_REQUIRED/)
})

test('missing, duplicate, extra, reordered or nonphysical identities refuse independently pinned coverage',()=>{
 for(const mutate of [value=>value.pop(),value=>value.push(value[0]),value=>value.push({schema:'public',table:'unknown',kind:'r'}),value=>{value[0].kind='S'},value=>{value[0].kind='v'},value=>value.reverse()]){
  const changed=structuredClone(tables);mutate(changed);assert.throws(()=>assertOriginalPhysicalGeometryIdentity(scope,changed),/COMPLETE_ORIGINAL_PHYSICAL_IDENTITIES_REQUIRED/)
 }
 assert.throws(()=>assertOriginalPhysicalGeometryIdentity(scope.slice(1),tables),/COMPLETE_ORIGINAL_PHYSICAL_SCOPE_REQUIRED/)
})

test('actual readonly query producer matches pinned784 query and preserves immutable96 query bytes',()=>{
 const file=fileURLToPath(new URL('./union-eyes-table-geometry.ts',import.meta.url)),text=readFileSync(file,'utf8'),source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true)
 const functions=source.statements.filter(node=>ts.isFunctionDeclaration(node)&&['checkedScope','tableGeometryCatalogQuery'].includes(node.name?.text))
 assert.equal(functions.length,2)
 const code=ts.transpileModule(functions.map(node=>node.getText(source)).join('\n')+'\nexports.query=tableGeometryCatalogQuery',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 const module={exports:{}};vm.runInNewContext(code,{module,exports:module.exports});const query=module.exports.query
 assert.equal(sha(query(scope)),ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256)
 assert.match(query(scope),/^SELECT /)
 const bytes=readFileSync(new URL('../../../apps/union-eyes/db/auth/managed-predecessor-table-geometry-contract.json',import.meta.url))
 assert.equal(sha(bytes),'9628f2db1f176a8f73344d195e3d309ec4e4d25d2e53d7ec53dec38d9fba6c39')
 const original=JSON.parse(bytes.toString());assert.equal(original.scope.length,96);assert.equal(sha(query(original.scope)),original.querySha256)
})

test('both parent receipt consumers require source-bound fullscope/version/query rather than selfcounts',()=>{
 const geometry={scope,tables,querySha256:ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256,construction:{schema:'UE_ACTUAL_ORIGINAL_SOURCE_COMPLETE_PREDECESSOR/2',archivedCatalogSha256:ORIGINAL_CATALOGUE_FILE_SHA256,originalPhysicalScopeSha256:ORIGINAL_PHYSICAL_SCOPE_SHA256,originalPhysicalIdentitiesSha256:ORIGINAL_PHYSICAL_IDENTITIES_SHA256,originalPhysicalTables:784}}
 const receipt={schema:'UE_ACTUAL_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING/2',combinedQuerySha256:geometry.querySha256,originalPublicArtifactSha256:'9628f2db1f176a8f73344d195e3d309ec4e4d25d2e53d7ec53dec38d9fba6c39',publishedPublicTables:96,totalTables:784,originalPublicTables:773,originalAuthTables:11,originalPhysicalScopeSha256:ORIGINAL_PHYSICAL_SCOPE_SHA256,originalPhysicalIdentitiesSha256:ORIGINAL_PHYSICAL_IDENTITIES_SHA256,restoredLedgerRows:40}
 assert.equal(assertOriginalPhysicalSourceReceipt(receipt,geometry).totalTables,784)
 for(const delta of [{schema:'UE_ACTUAL_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING/1'},{totalTables:107},{originalPublicTables:96},{publishedPublicTables:773},{restoredLedgerRows:39},{combinedQuerySha256:'a'.repeat(64)},{originalPhysicalScopeSha256:'a'.repeat(64)},{originalPhysicalIdentitiesSha256:'a'.repeat(64)}])assert.throws(()=>assertOriginalPhysicalSourceReceipt({...receipt,...delta},geometry))
 assert.throws(()=>assertOriginalPhysicalSourceReceipt(receipt,{...geometry,construction:{...geometry.construction,schema:'UE_ACTUAL_ORIGINAL_SOURCE_COMPLETE_PREDECESSOR/1'}}))
})
