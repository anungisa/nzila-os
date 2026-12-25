import {expect,it} from 'vitest'
import {compileRetentionPrimaryAuthoritySql,compileRetentionPrimaryForTables,retentionPrimarySourceProfile} from '@/db/auth/retention-primary-disposition'
it('never derives an embedding grant from an installation target or an unproven source type',()=>{
 for(const columns of [[],[{name:'embedding',type:'vector(1536)',notNull:false}],[{name:'embedding',type:'vector(1536)',notNull:false,generated:false,sourceOwnedExtension:'unreviewed',sourceProfile:'ue.source.vector1536.v1'}]]){
  const tables=[{name:'knowledge_base',columns}];expect(retentionPrimarySourceProfile(tables)).toBe('none');expect(compileRetentionPrimaryForTables(tables)).not.toContain('GRANT UPDATE(embedding)')
 }
})
it('admits a static vector-column grant only for explicit source-owned nullable non-generated public vector1536 evidence',()=>{
 const column={name:'embedding',type:'public.vector(1536)',notNull:false,generated:false,sourceOwnedExtension:'public.vector',sourceProfile:'ue.source.vector1536.v1'}
 expect(retentionPrimarySourceProfile([{name:'knowledge_base',columns:[column]}])).toBe('pgvector1536')
 const sql=compileRetentionPrimaryAuthoritySql('pgvector1536');expect(sql).toContain('GRANT UPDATE(embedding) ON public.knowledge_base');expect(sql).toContain("e.extname='vector'")
 expect(sql).not.toContain('DO $copy_vector$')
})
