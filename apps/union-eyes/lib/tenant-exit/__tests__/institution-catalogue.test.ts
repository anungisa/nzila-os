import { it,expect } from 'vitest'
import { projectInstitutionRow,assertCatalogueClassification } from '../institution-catalogue'
import type { InstitutionClassification } from '../institution-catalogue-contract'
const relation={relation:'fixture_records',dataClass:'case_file',shapeSha256:'a'.repeat(64),disposition:'portable' as const,organizationColumn:'organization_id',keyColumn:'id',authorityReference:'Synthetic adopted institution classification',columns:[
  {column:'id',handling:'scalar' as const},{column:'organization_id',handling:'withhold' as const},{column:'metadata',handling:'json_leaves' as const,paths:[['public','title']]},{column:'secret_token',handling:'withhold' as const}]}
const actual={relation:relation.relation,kind:'r',shapeSha256:relation.shapeSha256,columns:[{name:'id',type:'uuid',nullable:false,primary:true},{name:'organization_id',type:'uuid',nullable:false,primary:false},{name:'metadata',type:'jsonb',nullable:false,primary:false},{name:'secret_token',type:'text',nullable:true,primary:false}]}
const catalogue={relations:[actual],catalogueSha256:'b'.repeat(64)}
const plan={catalogueSha256:catalogue.catalogueSha256,relations:[relation]} as unknown as InstitutionClassification
it('requires every actual relation and column, including withheld secrets',()=>{
  expect(()=>assertCatalogueClassification(catalogue,plan)).not.toThrow()
  expect(()=>assertCatalogueClassification({...catalogue,relations:[actual,{...actual,relation:'unknown_relation'}]},plan)).toThrow('EXIT_CATALOGUE_CHANGED')
  expect(()=>assertCatalogueClassification(catalogue,{...plan,relations:[{...relation,columns:relation.columns.slice(0,-1)}]})).toThrow('EXIT_RELATION_UNCLASSIFIED')
})
it('reconstructs only adopted scalar leaves and never carries private siblings',()=>{
  const row={id:'fixture-id',organization_id:'org',metadata:{public:{title:'Shareable',private:'never'},notes:{privilege:'never'}},secret_token:'never'}
  expect(projectInstitutionRow(row,relation)).toEqual({id:'fixture-id',metadata:[{path:['public','title'],value:'Shareable'}]})
})
it('refuses object/array leaves, sensitive paths, secret columns and unbound ownership or key tuples',()=>{
  expect(()=>projectInstitutionRow({metadata:{public:{title:{hidden:'never'}}}},relation)).toThrow('EXIT_JSON_LEAF_NOT_SCALAR')
  for(const changed of [
    {...relation,columns:relation.columns.map(c=>c.column==='secret_token'?{column:c.column,handling:'scalar' as const}:c)},
    {...relation,columns:relation.columns.map(c=>c.column==='metadata'?{column:c.column,handling:'json_leaves' as const,paths:[['secret_token']]}:c)},
    {...relation,organizationColumn:'id'},
  ])expect(()=>assertCatalogueClassification(catalogue,{...plan,relations:[changed]})).toThrow()
  expect(()=>assertCatalogueClassification({...catalogue,relations:[{...actual,columns:actual.columns.map(c=>c.name==='organization_id'?{...c,primary:true}:c)}]},plan)).toThrow('EXIT_SCOPE_ADAPTER_REQUIRED')
})

it('admits the entire physical primary tuple and exact current canonical FK path only',()=>{
 const root={...actual,relation:'root_records',columns:actual.columns.filter(c=>c.name!=='secret_token')}
 const edge={column:'root_id',relation:root.relation,referencedColumn:'id'}
 const child={relation:'child_records',kind:'r',shapeSha256:'c'.repeat(64),foreignKeys:[edge],ownershipPath:[edge],columns:[{name:'root_id',type:'uuid',nullable:false,primary:true},{name:'member_key',type:'text',nullable:false,primary:true},{name:'title',type:'text',nullable:false,primary:false}]}
 const childRule={...relation,relation:child.relation,shapeSha256:child.shapeSha256,organizationColumn:'organization_id',keyColumn:null,keyColumns:['root_id','member_key'],ownershipPath:[edge],columns:child.columns.map(c=>({column:c.name,handling:'scalar' as const}))}
 const rootRule={...relation,relation:root.relation,disposition:'retained' as const,columns:root.columns.map(c=>({column:c.name,handling:'withhold' as const}))}
 const complete={catalogueSha256:'d'.repeat(64),relations:[root,child]},classified={...plan,catalogueSha256:complete.catalogueSha256,relations:[rootRule,childRule]}
 expect(()=>assertCatalogueClassification(complete,classified)).not.toThrow()
 expect(()=>assertCatalogueClassification(complete,{...classified,relations:[rootRule,{...childRule,keyColumns:['root_id']}]})).toThrow('EXIT_SCOPE_ADAPTER_REQUIRED')
 expect(()=>assertCatalogueClassification({...complete,relations:[root,{...child,foreignKeys:[]}]},classified)).toThrow('EXIT_SCOPE_ADAPTER_REQUIRED')
 expect(()=>assertCatalogueClassification({...complete,relations:[root,{...child,ownershipPath:null}]},classified)).toThrow('EXIT_SCOPE_ADAPTER_REQUIRED')
})

it('accounts for nonpublic relations while disclosing only the exact safe auth metadata adapter',()=>{
 const auth={relation:'user_management.org_auth_policies',kind:'r',shapeSha256:'e'.repeat(64),ownershipPath:[],columns:[{name:'organization_id',type:'uuid',nullable:false,primary:true},{name:'password_reset_allowed',type:'boolean',nullable:false,primary:false},{name:'allowed_email_domains',type:'jsonb',nullable:true,primary:false}]}
 const global={relation:'user_management.users',kind:'r',shapeSha256:'f'.repeat(64),ownershipPath:null,columns:[{name:'user_id',type:'text',nullable:false,primary:true},{name:'password_hash',type:'text',nullable:true,primary:false}]}
 const rule={...relation,relation:auth.relation,shapeSha256:auth.shapeSha256,dataClass:'governance_shared',keyColumn:'organization_id',columns:auth.columns.map(c=>({column:c.name,handling:c.name==='password_reset_allowed'?'scalar' as const:'withhold' as const}))}
 const shared={...relation,relation:global.relation,shapeSha256:global.shapeSha256,dataClass:'governance_shared',disposition:'shared' as const,organizationColumn:null,keyColumn:null,columns:global.columns.map(c=>({column:c.name,handling:'withhold' as const}))}
 const complete={catalogueSha256:'0'.repeat(64),relations:[auth,global]},classified={...plan,catalogueSha256:complete.catalogueSha256,relations:[rule,shared]}
 expect(()=>assertCatalogueClassification(complete,classified)).not.toThrow()
 expect(()=>assertCatalogueClassification(complete,{...classified,relations:[{...rule,columns:rule.columns.map(c=>c.column==='allowed_email_domains'?{column:c.column,handling:'json_leaves' as const,paths:[['domain']]}:c)},shared]})).toThrow('EXIT_SECRET_COLUMN')
 expect(()=>assertCatalogueClassification(complete,{...classified,relations:[rule,{...shared,columns:shared.columns.map(c=>({column:c.column,handling:'scalar' as const}))}]})).toThrow('EXIT_SECRET_COLUMN')
 expect(()=>assertCatalogueClassification({...complete,relations:[{...auth,ownershipPath:null},global]},classified)).toThrow('EXIT_SCOPE_ADAPTER_REQUIRED')
})
