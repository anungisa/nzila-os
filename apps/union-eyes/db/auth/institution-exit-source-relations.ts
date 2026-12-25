/** Canonical producer metadata, never a target-driven grant installer. Only
 * unambiguous non-null declared FK paths may establish indirect ownership. */
export interface ExitSourceForeignKey{column:string;table:string;referencedColumn:string;constraintColumns?:readonly {column:string;referencedColumn:string}[]}
export interface ExitOwnershipEdge{column:string;relation:string;referencedColumn:string}
export interface ExitSourceTableInput{name:string;columns:readonly {name:string;type:string;notNull:boolean}[];foreignKeys?:readonly ExitSourceForeignKey[]}
export interface ExitSourceRelation{relation:string;table:string;columns:readonly {name:string;type:string;notNull:boolean}[];directOrganization:boolean;ownershipPath:readonly ExitOwnershipEdge[]|null}
const identifier=/^[a-z_][a-z0-9_]{0,62}$/
const retainedControl=(name:string)=>name.startsWith('ue_tenant_exit_')||['audit_logs','ue_governance_instrument_versions','ue_authority_approval_requests','ue_authority_approval_decisions'].includes(name)
export function exitSourceRelationsForTables(tables:readonly ExitSourceTableInput[]):ExitSourceRelation[]{
 const seen=new Set<string>()
 const sources=tables.filter(table=>!table.name.includes('.')||table.name.startsWith('public.')).map(input=>{
  const table={...input,name:input.name.startsWith('public.')?input.name.slice(7):input.name}
  if(!identifier.test(table.name)||seen.has(table.name)||!table.columns.length||table.columns.some(c=>!identifier.test(c.name))||new Set(table.columns.map(c=>c.name)).size!==table.columns.length)throw Error('EXIT_CANONICAL_SOURCE_RELATION_REQUIRED')
  seen.add(table.name);return table
 })
 const byName=new Map(sources.map(t=>[t.name,t]))
 const paths=(name:string,visited:ReadonlySet<string>):ExitOwnershipEdge[][]=>{
  const table=byName.get(name)
  if(!table||retainedControl(name)||visited.has(name)||visited.size>=6)return []
  if(table.columns.some(c=>c.name==='organization_id'&&c.type==='uuid'))return [[]]
  const next=new Set([...visited,name]),answers:ExitOwnershipEdge[][]=[],seenPaths=new Set<string>()
  for(const fk of table.foreignKeys??[]){
   // A flattened composite FK leg is never an independent ownership proof.
   if(fk.constraintColumns&&(fk.constraintColumns.length!==1||fk.constraintColumns[0].column!==fk.column||fk.constraintColumns[0].referencedColumn!==fk.referencedColumn))continue
   const parent=fk.table.startsWith('public.')?fk.table.slice(7):fk.table
   if(!identifier.test(parent)||!identifier.test(fk.column)||!identifier.test(fk.referencedColumn))continue
   const column=table.columns.find(c=>c.name===fk.column),target=byName.get(parent)?.columns.find(c=>c.name===fk.referencedColumn)
   if(!column?.notNull||!target||column.type!==target.type)continue
   for(const rest of paths(parent,next)){
    const path=[{column:fk.column,relation:parent,referencedColumn:fk.referencedColumn},...rest],identity=JSON.stringify(path)
    if(!seenPaths.has(identity)){seenPaths.add(identity);answers.push(path);if(answers.length===2)return answers}
   }
  }
  return answers
 }
 return sources.map(table=>{
  const candidates=paths(table.name,new Set()),unique=[...new Map(candidates.map(p=>[JSON.stringify(p),p])).values()]
  return {relation:'public.'+table.name,table:table.name,columns:table.columns.map(c=>({...c})),directOrganization:table.columns.some(c=>c.name==='organization_id'&&c.type==='uuid'),ownershipPath:unique.length===1?unique[0]:null}
 }).sort((a,b)=>a.relation.localeCompare(b.relation))
}
/** Source-compiled joins use identifiers already validated above. */
export function exitOwnershipPredicate(path:readonly ExitOwnershipEdge[],alias:string,organization:string){
 if(!path.length)return `${alias}.organization_id=${organization}`
 const joins=path.map((edge,index)=>`${index?'JOIN':'FROM'} public.${edge.relation} exit_parent_${index}${index?` ON exit_parent_${index}.${edge.referencedColumn}=exit_parent_${index-1}.${edge.column}`:''}`).join(' ')
 return `EXISTS(SELECT 1 ${joins} WHERE exit_parent_0.${path[0].referencedColumn}=${alias}.${path[0].column} AND exit_parent_${path.length-1}.organization_id=${organization})`
}
