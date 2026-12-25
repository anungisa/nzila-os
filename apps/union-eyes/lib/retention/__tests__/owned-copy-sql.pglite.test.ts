/** Component SQL fragment evidence only. Existing engine/kernel tests cover adoption, principal fences and mandatory receipts. */
import {PGlite} from '@electric-sql/pglite'
import {randomUUID} from 'node:crypto'
import {afterEach,beforeEach,expect,it} from 'vitest'
import {copyTargetSchema,OWNED_COPY_MARKER} from '../owned-copy-contract'
import {OWNED_COPY_DECLARE_SQL,OWNED_COPY_SELECT_SQL,OWNED_COPY_UPDATE_SQL,OWNED_COPY_READBACK_SQL,ownedCopyEmbeddingGrantSql} from '../owned-copy-sql'
let db:PGlite
const org=randomUUID(),other=randomUUID(),row=randomUUID(),parent=randomUUID(),internal=randomUUID(),inventory=randomUUID(),copyId=randomUUID()
let rule:Record<string,unknown>
const apply=async()=> (await db.query<{value:{outcome:string;source:Record<string,unknown>}}>('SELECT source_fragment($1,$2,$3::jsonb) AS value',[org,row,JSON.stringify(rule)])).rows[0].value
beforeEach(async()=>{
 db=new PGlite();rule=copyTargetSchema.parse({adapter:'knowledge_base_case_search_v1',copyId,systemId:'union-eyes-postgres',kind:'search',custody:'institution',dataClass:'case_file',relation:'knowledge_base',resourceId:row,sourceRelation:'claims',sourceResourceId:parent,version:2,sourceSha256:'a'.repeat(64),effect:'redact_content'})
 await db.exec(`CREATE TABLE knowledge_base(id uuid PRIMARY KEY,organization_id uuid,version integer,source_type text,source_id text,title text,content text,summary text,source_url text,tags jsonb,keywords jsonb,is_active boolean,created_at timestamptz,updated_at timestamptz);
 CREATE TABLE claims(id uuid,claim_id uuid,organization_id uuid,status text,closed_at timestamptz);CREATE TABLE grievances(id uuid,organization_id uuid,status text,closed_at timestamptz);
 CREATE TABLE ue_legal_holds(organization_id uuid,released_at timestamptz,data_classes text[],resource_ids uuid[]);
 CREATE TABLE ue_governance_instrument_versions(id uuid,organization_id uuid,content jsonb);`)
 await db.query("INSERT INTO claims VALUES($1,$2,$3,'closed',clock_timestamp()-interval '400 days')",[internal,parent,org])
 await db.query("INSERT INTO knowledge_base VALUES($1,$2,2,'case',$3,'private title','private copy','private summary','protected-locator','[\"private-tag\"]','[\"private-keyword\"]',true,clock_timestamp()-interval '300 days',clock_timestamp()-interval '300 days')",[row,org,parent])
 await db.query('INSERT INTO ue_governance_instrument_versions VALUES($1,$2,$3::jsonb)',[inventory,org,JSON.stringify({classes:[{dataClass:'case_file',copies:[{copyId,systemId:'union-eyes-postgres',kind:'search',custody:'institution'}]}]})])
 await db.exec(`CREATE FUNCTION source_fragment(row_org uuid,target uuid,target_rule jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE source jsonb;after_source jsonb;v record;row_class text;parent_id uuid;anchor timestamptz;result text:='redacted';${OWNED_COPY_DECLARE_SQL}
 BEGIN SELECT jsonb_build_object('informationInventory',jsonb_build_object('versionId','${inventory}')) AS content INTO v;
 CASE target_rule->>'relation' ${OWNED_COPY_SELECT_SQL} ELSE RAISE EXCEPTION 'UNSUPPORTED';END CASE;
 IF EXISTS(SELECT FROM ue_legal_holds h WHERE h.organization_id=row_org AND h.released_at IS NULL AND 'case_file'=ANY(h.data_classes) AND(h.resource_ids IS NULL OR target=ANY(h.resource_ids) OR parent_id=ANY(h.resource_ids))) THEN result:='held';END IF;
 IF result='redacted' AND anchor>clock_timestamp()-interval '180 days' THEN result:='not_due';END IF;
 IF target_rule->>'effect'='retain_protected' THEN result:='retained_protected';END IF;
 IF result='redacted' THEN CASE target_rule->>'relation' ${OWNED_COPY_UPDATE_SQL} ELSE RAISE EXCEPTION 'UNSUPPORTED';END CASE;END IF;
 CASE target_rule->>'relation' ${OWNED_COPY_READBACK_SQL} ELSE RAISE EXCEPTION 'UNSUPPORTED';END CASE;
 RETURN jsonb_build_object('outcome',result,'source',after_source);END$$;`)
})
afterEach(async()=>db.close())
it('redacts exact SQL search payload while preserving canonical source, version and provenance identities',async()=>{
 const v=await apply();expect(v.outcome).toBe('redacted');expect(v.source).toMatchObject({id:row,organization_id:org,version:2,source_type:'case',source_id:parent,title:OWNED_COPY_MARKER,content:OWNED_COPY_MARKER,summary:null,source_url:null,tags:[],keywords:[],is_active:false})
 expect((await db.query('SELECT status FROM claims')).rows).toEqual([{status:'closed'}])
})
it.each(['row','public_parent','internal_parent','all'])('retains a %s held search copy without clearing bytes',async kind=>{
 await db.query('INSERT INTO ue_legal_holds VALUES($1,NULL,ARRAY[\'case_file\'],$2::uuid[])',[org,kind==='all'?null:[kind==='row'?row:kind==='internal_parent'?internal:parent]])
 expect((await apply()).outcome).toBe('held');expect((await db.query<{content:string}>('SELECT content FROM knowledge_base')).rows[0].content).toBe('private copy')
})
it('refuses foreign or mismatched parent/version/inventory identities',async()=>{
 rule.version=3;await expect(apply()).rejects.toThrow('EXACT_SOURCE_AND_INVENTORY');rule.version=2
 await db.query('UPDATE claims SET organization_id=$1',[other]);await expect(apply()).rejects.toThrow('CANONICAL_PARENT')
})
it('retains active parents and recent copies under the current period',async()=>{
 await db.exec("UPDATE claims SET status='open'");expect((await apply()).outcome).toBe('active')
 await db.exec("UPDATE claims SET status='closed';UPDATE knowledge_base SET updated_at=clock_timestamp()");expect((await apply()).outcome).toBe('not_due')
})
it('retains nonnull unadmitted vector content and never derives an installation grant from target discovery',async()=>{
 await db.exec("ALTER TABLE knowledge_base ADD COLUMN embedding text;UPDATE knowledge_base SET embedding='[0.1,0.2]'")
 expect((await apply()).outcome).toBe('retained_protected');expect((await db.query<{content:string}>('SELECT content FROM knowledge_base')).rows[0].content).toBe('private copy')
 expect(ownedCopyEmbeddingGrantSql('owned_executor')).toBe('');expect(ownedCopyEmbeddingGrantSql('owned_executor','pgvector1536')).toBe('GRANT UPDATE(embedding) ON public.knowledge_base TO owned_executor;')
})
