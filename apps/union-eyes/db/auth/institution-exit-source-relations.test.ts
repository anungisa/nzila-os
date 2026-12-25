import {expect,it} from 'vitest'
import {exitSourceRelationsForTables} from './institution-exit-source-relations'
const uuid=(name:string,notNull=true)=>({name,type:'uuid',notNull})
const root={name:'root_records',columns:[uuid('id'),uuid('organization_id',false)]}
it('binds nested child ownership only through unambiguous nonnull declared canonical foreign keys',()=>{
 const child={name:'child_records',columns:[uuid('id'),uuid('root_id')],foreignKeys:[{column:'root_id',table:'root_records',referencedColumn:'id'}]}
 const grandchild={name:'grandchild_records',columns:[uuid('id'),uuid('child_id')],foreignKeys:[{column:'child_id',table:'child_records',referencedColumn:'id'}]}
 const relations=exitSourceRelationsForTables([root,child,grandchild])
 expect(relations.find(r=>r.table==='grandchild_records')?.ownershipPath).toEqual([{column:'child_id',relation:'child_records',referencedColumn:'id'},{column:'root_id',relation:'root_records',referencedColumn:'id'}])
 expect(exitSourceRelationsForTables([root,{...child,foreignKeys:[]}]).find(r=>r.table==='child_records')?.ownershipPath).toBeNull()
 expect(exitSourceRelationsForTables([root,{...child,columns:[uuid('id'),uuid('root_id',false)]}]).find(r=>r.table==='child_records')?.ownershipPath).toBeNull()
 const ambiguous={...child,columns:[...child.columns,uuid('other_root')],foreignKeys:[...child.foreignKeys,{column:'other_root',table:'root_records',referencedColumn:'id'}]}
 expect(exitSourceRelationsForTables([root,ambiguous]).find(r=>r.table==='child_records')?.ownershipPath).toBeNull()
})
it('refuses a cycle, unregistered foreign source, mismatched types and target-style invalid identifiers',()=>{
 const orphan={name:'orphan_records',columns:[uuid('id'),uuid('parent_id')],foreignKeys:[{column:'parent_id',table:'orphan_records',referencedColumn:'id'}]}
 expect(exitSourceRelationsForTables([orphan])[0].ownershipPath).toBeNull()
 expect(exitSourceRelationsForTables([{...orphan,foreignKeys:[{column:'parent_id',table:'missing_source',referencedColumn:'id'}]}])[0].ownershipPath).toBeNull()
 expect(exitSourceRelationsForTables([root,{...orphan,columns:[uuid('id'),{name:'parent_id',type:'text',notNull:true}],foreignKeys:[{column:'parent_id',table:root.name,referencedColumn:'id'}]}]).find(r=>r.table==='orphan_records')?.ownershipPath).toBeNull()
 expect(()=>exitSourceRelationsForTables([{name:'unsafe;grant',columns:[uuid('id')]}])).toThrow('EXIT_CANONICAL_SOURCE_RELATION_REQUIRED')
})

it('does not treat the nonnull leg of a nullable composite foreign key as ownership',()=>{
 const child={name:'composite_fk_records',columns:[uuid('id'),uuid('root_id'),uuid('root_partition',false)],foreignKeys:[{column:'root_id',table:root.name,referencedColumn:'id',constraintColumns:[{column:'root_id',referencedColumn:'id'},{column:'root_partition',referencedColumn:'organization_id'}]},{column:'root_partition',table:root.name,referencedColumn:'organization_id',constraintColumns:[{column:'root_id',referencedColumn:'id'},{column:'root_partition',referencedColumn:'organization_id'}]}]}
 expect(exitSourceRelationsForTables([root,child]).find(r=>r.table===child.name)?.ownershipPath).toBeNull()
})

it('retains self-mutating progress, canonical audit and private authority parents explicitly',()=>{
 for(const name of ['ue_tenant_exit_programmes','audit_logs','ue_governance_instrument_versions']){
  const control={...root,name},child={name:'control_child',columns:[uuid('id'),uuid('parent_id')],foreignKeys:[{column:'parent_id',table:name,referencedColumn:'id'}]}
  expect(exitSourceRelationsForTables([control,child]).every(r=>r.ownershipPath===null)).toBe(true)
 }
})
