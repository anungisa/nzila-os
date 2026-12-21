/** Fragments for the EXISTING critical retention executor/function/receipt. No separate disposal engine. */
import {OWNED_COPY_MARKER} from './owned-copy-contract'
export const OWNED_COPY_DECLARE_SQL='copy_parent jsonb;copy_parent_id uuid;'
export type OwnedCopyVectorProfile='none'|'pgvector1536'
export const ownedCopySelectSql=(profile:OwnedCopyVectorProfile='none')=>`
 WHEN 'knowledge_base' THEN
  SELECT to_jsonb(s) INTO source FROM public.knowledge_base s WHERE s.organization_id=row_org AND s.id=target FOR UPDATE;
  IF source IS NULL OR target_rule->>'adapter' IS DISTINCT FROM 'knowledge_base_case_search_v1' OR target_rule->>'relation' IS DISTINCT FROM 'knowledge_base'
   OR target_rule->>'systemId' IS DISTINCT FROM 'union-eyes-postgres' OR target_rule->>'kind' IS DISTINCT FROM 'search' OR target_rule->>'custody' IS DISTINCT FROM 'institution'
   OR target_rule->>'dataClass' IS DISTINCT FROM 'case_file' OR source->>'source_id' IS DISTINCT FROM target_rule->>'sourceResourceId'
   OR (source->>'version')::integer IS DISTINCT FROM (target_rule->>'version')::integer
   OR NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions i CROSS JOIN LATERAL jsonb_array_elements(i.content->'classes') cls
    CROSS JOIN LATERAL jsonb_array_elements(cls->'copies') cp WHERE i.organization_id=row_org
     AND i.id=(v.content->'informationInventory'->>'versionId')::uuid AND cls->>'dataClass'='case_file'
     AND cp->>'copyId'=target_rule->>'copyId' AND cp->>'systemId'='union-eyes-postgres' AND cp->>'kind'='search' AND cp->>'custody'='institution')
   THEN RAISE EXCEPTION 'OWNED_COPY_EXACT_SOURCE_AND_INVENTORY_REQUIRED';END IF;
  parent_id:=(target_rule->>'sourceResourceId')::uuid;
  IF target_rule->>'sourceRelation'='claims' AND source->>'source_type'='case' THEN
   SELECT to_jsonb(p) INTO copy_parent FROM public.claims p WHERE p.organization_id=row_org AND p.claim_id=parent_id FOR SHARE;
  ELSIF target_rule->>'sourceRelation'='grievances' AND source->>'source_type'='grievance' THEN
   SELECT to_jsonb(p) INTO copy_parent FROM public.grievances p WHERE p.organization_id=row_org AND p.id=parent_id FOR SHARE;
  ELSE RAISE EXCEPTION 'OWNED_COPY_CANONICAL_PARENT_REQUIRED';END IF;
  IF copy_parent IS NULL THEN RAISE EXCEPTION 'OWNED_COPY_CANONICAL_PARENT_REQUIRED';END IF;
  copy_parent_id:=(copy_parent->>'id')::uuid;row_class:='case_file';
  ${profile==='none'?"IF source ? 'embedding' THEN result:='retained_protected';END IF;":''}
  anchor:=greatest((copy_parent->>'closed_at')::timestamptz,(source->>'created_at')::timestamptz,(source->>'updated_at')::timestamptz);
  IF copy_parent->>'status' NOT IN('closed','rejected','withdrawn','denied','closed_no_case') OR copy_parent->>'closed_at' IS NULL THEN result:='active';END IF;
  IF EXISTS(SELECT FROM public.ue_legal_holds h WHERE h.organization_id=row_org AND h.released_at IS NULL
    AND 'case_file'=ANY(h.data_classes) AND(h.resource_ids IS NULL OR copy_parent_id=ANY(h.resource_ids))) THEN result:='held';END IF;
`
/** Optional extension column is accessed dynamically only after exact source shape admission. */
export const OWNED_COPY_EMBEDDING_PRESENT_SQL=`EXISTS(SELECT FROM pg_attribute a JOIN pg_type t ON t.oid=a.atttypid
 JOIN pg_namespace n ON n.oid=t.typnamespace WHERE a.attrelid='public.knowledge_base'::regclass AND a.attname='embedding'
 AND a.attnum>0 AND NOT a.attisdropped AND NOT a.attnotnull AND a.attgenerated='' AND a.attidentity=''
 AND n.nspname='public' AND t.typname='vector' AND a.atttypmod=1536
 AND EXISTS(SELECT FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
  WHERE d.classid='pg_type'::regclass AND d.objid=t.oid AND d.deptype='e' AND e.extname='vector'))`
export const ownedCopyUpdateSql=(profile:OwnedCopyVectorProfile='none')=>`
 WHEN 'knowledge_base' THEN
  ${profile==='pgvector1536'?`IF NOT(${OWNED_COPY_EMBEDDING_PRESENT_SQL}) THEN RAISE EXCEPTION 'OWNED_COPY_VECTOR_SOURCE_SHAPE_UNSUPPORTED';END IF;`:"IF source ? 'embedding' THEN RAISE EXCEPTION 'OWNED_COPY_VECTOR_PROFILE_NOT_ADMITTED';END IF;"}
  UPDATE public.knowledge_base SET title='${OWNED_COPY_MARKER}',content='${OWNED_COPY_MARKER}',summary=NULL,source_url=NULL,tags='[]'::jsonb,keywords='[]'::jsonb,is_active=false,updated_at=clock_timestamp()
   WHERE organization_id=row_org AND id=target;
  ${profile==='pgvector1536'?"EXECUTE 'UPDATE public.knowledge_base SET embedding=NULL WHERE organization_id=$1 AND id=$2' USING row_org,target;":''}
`
export const OWNED_COPY_READBACK_SQL="WHEN 'knowledge_base' THEN SELECT to_jsonb(s) INTO after_source FROM public.knowledge_base s WHERE s.organization_id=row_org AND s.id=target;"
export function ownedCopyEmbeddingGrantSql(role:string,profile:OwnedCopyVectorProfile='none'){
 if(!/^[a-z_][a-z0-9_]*$/.test(role))throw Error('OWNED_COPY_ROLE_INVALID')
 return profile==='pgvector1536'?`GRANT UPDATE(embedding) ON public.knowledge_base TO ${role};`:''
}
export const OWNED_COPY_SELECT_SQL=ownedCopySelectSql()
export const OWNED_COPY_UPDATE_SQL=ownedCopyUpdateSql()
