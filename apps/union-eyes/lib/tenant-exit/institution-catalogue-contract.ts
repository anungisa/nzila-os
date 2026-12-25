import { z } from 'zod'
import { institutionDocumentRuleSchema } from './institution-document-custody-contract'
import { RETENTION_SOURCE_CLASSES } from '@/lib/retention/retention-obligation-contract'
import { DATA_CLASS_IDS } from '@/lib/retention/data-classes'

export const INSTITUTION_CLASSIFICATION_SCHEMA = 'ue.exit-institution-classification.v1'
const digest=z.string().regex(/^[a-f0-9]{64}$/)
const identifier=z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/)
export const institutionOwnershipEdge=z.strictObject({column:identifier,relation:z.string().regex(/^(?:[a-z_][a-z0-9_]{0,62}\.)?[a-z_][a-z0-9_]{0,62}$/),referencedColumn:identifier})
const path=z.array(z.string().min(1).max(128)).min(1).max(8)
/** A complete catalogue classification is adopted through the existing private
 * exit-portability namespace. Every physical relation and every column is
 * accounted for; unknown relations/columns invalidate the whole admission.
 * Nested objects are reconstructed from explicit leaf paths, never redacted by
 * a list of guessed sensitive field names.
 */
export const institutionClassificationSchema=z.strictObject({
  schema:z.literal(INSTITUTION_CLASSIFICATION_SCHEMA),state:z.enum(['active','revoked']),
  organizationId:z.uuid(),programmeId:z.uuid(),capturePrincipalId:z.string().min(1).max(200),
  purpose:z.literal('institutional_successor'),recipientId:z.string().min(1).max(200),
  destinationId:z.string().min(1).max(200),transferOperationId:z.uuid(),recipientEncryption:z.strictObject({algorithm:z.literal('RSA-OAEP-256'),sha256:digest}),
  informationInventory:z.strictObject({versionId:z.uuid(),contentSha256:digest}),
  catalogueSha256:digest,validFrom:z.int().positive(),expiresAt:z.int().positive(),
  documents:z.array(institutionDocumentRuleSchema).max(500).default([]),
  relations:z.array(z.strictObject({
    relation:z.string().regex(/^(?:[a-z_][a-z0-9_]{0,62}\.)?[a-z_][a-z0-9_]{0,62}$/),shapeSha256:digest,dataClass:z.string().refine(value=>[...DATA_CLASS_IDS,'governance_shared'].includes(value)),
    disposition:z.enum(['portable','retained','shared','excluded']),
    authorityReference:z.string().trim().min(10).max(2000),
    // Cross-institution tables never become scoped by a guessed ownership key.
    organizationColumn:identifier.nullable(),keyColumn:identifier.nullable(),
    keyColumns:z.array(identifier).min(1).max(8).optional(),ownershipPath:z.array(institutionOwnershipEdge).max(6).optional(),
    columns:z.array(z.discriminatedUnion('handling',[
      z.strictObject({column:identifier,handling:z.literal('withhold')}),
      z.strictObject({column:identifier,handling:z.literal('scalar')}),
      z.strictObject({column:identifier,handling:z.literal('json_leaves'),paths:z.array(path).max(100)}),
    ])).max(500),
  })).max(2000),sourceInstrument:z.string().trim().min(10).max(2000),
}).superRefine((value,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message})
  if(new Set(value.documents.map(d=>d.versionId)).size!==value.documents.length)issue('Duplicate document version')
  if(value.expiresAt<=value.validFrom)issue('Invalid classification window')
  if(new Set(value.relations.map(r=>r.relation)).size!==value.relations.length)issue('Duplicate relation')
  for(const relation of value.relations){
    if(RETENTION_SOURCE_CLASSES[relation.relation]&&RETENTION_SOURCE_CLASSES[relation.relation]!==relation.dataClass)issue('Protected relation data class differs')
    if(new Set(relation.columns.map(c=>c.column)).size!==relation.columns.length)issue('Duplicate column')
    if(relation.disposition==='portable'&&(!relation.organizationColumn||!(relation.keyColumns?.length||relation.keyColumn)))issue('Portable relation requires exact ownership path and primary key tuple')
    if(relation.keyColumns&&new Set(relation.keyColumns).size!==relation.keyColumns.length)issue('Duplicate primary key column')
    if(relation.keyColumns&&relation.keyColumn&&!(relation.keyColumns.length===1&&relation.keyColumns[0]===relation.keyColumn))issue('Conflicting primary key forms')
    for(const column of relation.columns)if(column.handling==='json_leaves'){
      const paths=column.paths.map(p=>JSON.stringify(p))
      if(new Set(paths).size!==paths.length)issue('Duplicate JSON leaf')
      for(const path of column.paths)if(column.paths.some(other=>other.length<path.length&&other.every((v,i)=>v===path[i])))issue('Overlapping JSON paths')
    }
  }
})
export type InstitutionClassification=z.infer<typeof institutionClassificationSchema>
export type CatalogueColumn={name:string;type:string;nullable:boolean;primary:boolean}
export type CatalogueRelation={relation:string;kind:string;columns:CatalogueColumn[];shapeSha256:string;foreignKeys?:{column:string;relation:string;referencedColumn:string}[];ownershipPath?:readonly {column:string;relation:string;referencedColumn:string}[]|null}
