import { createHash } from 'node:crypto'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import {exitAuthMetadataSource,exitAuthMetadataColumnAllowed} from '@/db/auth/institution-exit-auth-metadata'
import { exitSourceRelationsForTables } from '@/db/auth/institution-exit-source-relations'
import type { CatalogueRelation, InstitutionClassification } from './institution-catalogue-contract'
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
/** Physical pg_catalog is the authoritative census of the source estate. No RLS
 * content query, application schema import or organization-column name heuristic
 * may remove a relation from this list. Partition parents are listed once;
 * partitions, views and foreign tables require explicit non-portable handling.
 */
export async function readInstitutionCatalogue(exec:SqlExecutor){
  const rows=(await exec.query<CatalogueRelation>(`SELECT source.*,encode(sha256(convert_to(jsonb_build_array(kind,columns)::text,'UTF8')),'hex') AS "shapeSha256" FROM (SELECT CASE WHEN n.nspname='public' THEN c.relname ELSE n.nspname||'.'||c.relname END AS relation,c.relkind::text AS kind,
    coalesce((SELECT jsonb_agg(jsonb_build_object('column',ca.attname,'relation',CASE WHEN pn.nspname='public' THEN pc.relname ELSE pn.nspname||'.'||pc.relname END,'referencedColumn',pa.attname) ORDER BY ca.attname,pn.nspname,pc.relname,pa.attname) FROM pg_constraint fk JOIN pg_class pc ON pc.oid=fk.confrelid JOIN pg_namespace pn ON pn.oid=pc.relnamespace JOIN pg_attribute ca ON ca.attrelid=c.oid AND ca.attnum=fk.conkey[1] JOIN pg_attribute pa ON pa.attrelid=pc.oid AND pa.attnum=fk.confkey[1] WHERE fk.conrelid=c.oid AND fk.contype='f' AND fk.convalidated AND cardinality(fk.conkey)=1 AND cardinality(fk.confkey)=1),'[]'::jsonb) AS "foreignKeys",
    jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
      'nullable',NOT a.attnotnull,'primary',EXISTS(SELECT FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey))) ORDER BY a.attnum) AS columns
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE n.nspname NOT IN('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%' AND c.relkind IN('r','p','v','m','f') AND NOT c.relispartition
    GROUP BY c.oid,n.nspname,c.relname,c.relkind) source ORDER BY relation`)).rows
  if(rows.length>2000)throw Error('EXIT_CATALOGUE_BOUNDS')
  const scopes=exitSourceRelationsForTables(rows.map(row=>({name:row.relation,columns:row.columns.map(c=>({name:c.name,type:c.type,notNull:!c.nullable})),foreignKeys:row.foreignKeys?.map(f=>({column:f.column,table:f.relation,referencedColumn:f.referencedColumn}))})))
  const relations=rows.map(row=>({relation:row.relation,kind:row.kind,columns:row.columns,shapeSha256:row.shapeSha256,foreignKeys:row.foreignKeys??[],ownershipPath:exitAuthMetadataSource(row.relation)?[]:scopes.find(r=>r.table===row.relation)?.ownershipPath??null}))
  return {relations,catalogueSha256:hash(relations)}
}
const forbidden=/(?:password|secret|token|private_key|credential|session_cookie|refresh_token)/i
/** Exact equality, including excluded relations, catches additions, removed
 * columns and schema drift. A classification may never expose credential data.
 * JSON paths end at scalar leaves; arrays/objects are refused by projectRow.
 */
export function assertCatalogueClassification(catalogue:Awaited<ReturnType<typeof readInstitutionCatalogue>>,plan:InstitutionClassification){
  if(catalogue.catalogueSha256!==plan.catalogueSha256||catalogue.relations.length!==plan.relations.length)throw Error('EXIT_CATALOGUE_CHANGED')
  for(const actual of catalogue.relations){
    const classified=plan.relations.find(r=>r.relation===actual.relation)
    if(!classified||classified.shapeSha256!==actual.shapeSha256||classified.columns.length!==actual.columns.length)throw Error('EXIT_RELATION_UNCLASSIFIED')
    for(const column of actual.columns){
      const rule=classified.columns.find(c=>c.column===column.name)
      if(!rule)throw Error('EXIT_COLUMN_UNCLASSIFIED')
      if(rule.handling!=='withhold'&&(actual.relation.includes('.')?!exitAuthMetadataColumnAllowed(actual.relation,column.name,rule.handling):forbidden.test(column.name)))throw Error('EXIT_SECRET_COLUMN')
      if(rule.handling==='scalar'&&(/json|\[\]/.test(column.type)||column.type==='bytea'))throw Error('EXIT_NESTED_CLASSIFICATION_REQUIRED')
      if(rule.handling==='json_leaves'&&!/^jsonb?$/.test(column.type))throw Error('EXIT_JSON_COLUMN_REQUIRED')
      if(rule.handling==='json_leaves'&&rule.paths.some(path=>path.some(segment=>forbidden.test(segment)||['__proto__','constructor','prototype'].includes(segment))))throw Error('EXIT_SECRET_JSON_PATH')
    }
    if(classified.disposition==='portable'){
      if(actual.ownershipPath===null)throw Error('EXIT_SCOPE_ADAPTER_REQUIRED')
      const auth=exitAuthMetadataSource(actual.relation)
      if(actual.relation.includes('.')&&!auth)throw Error('EXIT_SCOPE_ADAPTER_REQUIRED')
      if(auth&&(classified.keyColumn!==auth.keyColumn&&!(classified.keyColumn===null&&classified.keyColumns?.length===1&&classified.keyColumns[0]===auth.keyColumn)))throw Error('EXIT_KEY_ADAPTER_REQUIRED')
      const keys=classified.keyColumns??(classified.keyColumn?[classified.keyColumn]:[]),physicalKeys=actual.columns.filter(c=>c.primary).map(c=>c.name)
      const path=classified.ownershipPath??[],terminal=path.length?catalogue.relations.find(r=>r.relation===path.at(-1)!.relation):actual
      const org=terminal?.columns.find(c=>c.name===classified.organizationColumn)
      if(classified.organizationColumn!=='organization_id'||!['r','p'].includes(actual.kind)||!org||org.type!=='uuid'||!keys.length||keys.length>8||physicalKeys.length!==keys.length||keys.some(k=>!physicalKeys.includes(k)))throw Error('EXIT_SCOPE_ADAPTER_REQUIRED')
      for(const key of keys){const column=actual.columns.find(c=>c.name===key)!;if(forbidden.test(key)||!/^uuid$|^text$|^(?:character varying|character)\(\d+\)$|^(?:smallint|integer|bigint)$/.test(column.type))throw Error('EXIT_KEY_ADAPTER_REQUIRED')}
      if(path.length){
        if(JSON.stringify(actual.ownershipPath)!==JSON.stringify(path))throw Error('EXIT_SCOPE_ADAPTER_REQUIRED')
        let source:CatalogueRelation=actual
        for(const edge of path){
          if(!source.foreignKeys?.some(f=>f.column===edge.column&&f.relation===edge.relation&&f.referencedColumn===edge.referencedColumn)||source.columns.find(c=>c.name===edge.column)?.nullable!==false)throw Error('EXIT_SCOPE_ADAPTER_REQUIRED')
          const parent=catalogue.relations.find(r=>r.relation===edge.relation)
          if(!parent||!['r','p'].includes(parent.kind))throw Error('EXIT_SCOPE_ADAPTER_REQUIRED')
          source=parent
        }
      }else if(!actual.columns.some(c=>c.name==='organization_id'&&c.type==='uuid'))throw Error('EXIT_SCOPE_ADAPTER_REQUIRED')
    }
  }
}
export function projectInstitutionRow(row:Record<string,unknown>,relation:InstitutionClassification['relations'][number]){
  const projected:Record<string,unknown>=Object.create(null)
  for(const rule of relation.columns){
    if(rule.handling==='withhold')continue
    const value=row[rule.column]
    if(rule.handling==='scalar'){
      if(value!==null&&typeof value==='object')throw Error('EXIT_NONSCALAR_VALUE')
      projected[rule.column]=value
    }else{
      // Return a path/value list so user keys cannot alter object prototypes or
      // accidentally merge an unclassified sibling into the output.
      projected[rule.column]=rule.paths.map(path=>{
        let leaf:unknown=value
        for(const segment of path){
          if(leaf===null||typeof leaf!=='object'||Array.isArray(leaf)||!Object.hasOwn(leaf,segment)){leaf=null;break}
          leaf=(leaf as Record<string,unknown>)[segment]
        }
        if(leaf!==null&&typeof leaf==='object')throw Error('EXIT_JSON_LEAF_NOT_SCALAR')
        return {path,value:leaf??null}
      })
    }
  }
  return projected
}
