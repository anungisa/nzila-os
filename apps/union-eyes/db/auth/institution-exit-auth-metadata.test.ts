import {getTableConfig} from 'drizzle-orm/pg-core'
import {describe,expect,it} from 'vitest'
import {authOrganizationUsers,authOrgPolicies} from '../../../../packages/db/src/schema/auth'
import {
 EXIT_AUTH_METADATA_SOURCES,EXIT_AUTH_METADATA_FREEZE_SOURCES,EXIT_AUTH_METADATA_EXPECTED_ACLS,
 exitAuthMetadataColumnAllowed,exitAuthMetadataSource,institutionExitAuthMetadataRelationViolations,
} from './institution-exit-auth-metadata'

describe('source-owned exact institution auth metadata descriptors',()=>{
 it('names only the two real canonical organization metadata relations',()=>{
  const actual=[authOrganizationUsers,authOrgPolicies].map(getTableConfig)
  expect(EXIT_AUTH_METADATA_SOURCES.map(source=>source.relation).sort()).toEqual(actual.map(table=>table.schema+'.'+table.name).sort())
  for(const source of EXIT_AUTH_METADATA_SOURCES){
   const table=actual.find(table=>table.name===source.table)!
   expect([...source.columns,...source.withheldColumns].sort()).toEqual(table.columns.map(column=>column.name).sort())
   expect(Object.keys(source.columnTypes).sort()).toEqual([...source.columns].sort())
   expect(table.columns.filter(column=>column.primary).map(column=>column.name)).toEqual([source.keyColumn])
   expect(table.columns.find(column=>column.name==='organization_id')?.notNull).toBe(true)
   for(const column of table.columns){
    if((source.columns as readonly string[]).includes(column.name))expect(['PgBoolean','PgUUID','PgVarchar','PgTimestamp']).toContain(column.columnType)
    else expect(column.columnType).toBe('PgJsonb')
   }
  }
 })
 it('withholds arbitrary JSON and permits only exact typed scalar field names',()=>{
  for(const source of EXIT_AUTH_METADATA_SOURCES){
   for(const column of source.columns)expect(exitAuthMetadataColumnAllowed(source.relation,column,'scalar')).toBe(true)
   for(const column of source.withheldColumns){
    expect(exitAuthMetadataColumnAllowed(source.relation,column,'scalar')).toBe(false)
    expect(exitAuthMetadataColumnAllowed(source.relation,column,'json_leaves')).toBe(false)
    expect(exitAuthMetadataColumnAllowed(source.relation,column,'withhold')).toBe(true)
   }
   for(const column of ['password_hash','session_token','refresh_token','secret_encrypted','unexpected'])expect(exitAuthMetadataColumnAllowed(source.relation,column,'scalar')).toBe(false)
  }
  // This exact source-known boolean is policy metadata, never a password value.
  expect(exitAuthMetadataColumnAllowed('user_management.org_auth_policies','password_reset_allowed','scalar')).toBe(true)
 })
 it.each(['user_management.users','user_management.user_sessions','user_management.invites','user_management.mfa_totp','user_management.organization_auth_policies','organization_users','public.organization_users'])(
  'does not create a metadata adapter for %s',relation=>{
   expect(exitAuthMetadataSource(relation)).toBeUndefined()
   expect(exitAuthMetadataColumnAllowed(relation,'organization_id','scalar')).toBe(false)
  },
 )
 it('freezes only the two exact qualified physical sources by their own organization',()=>{
  expect(EXIT_AUTH_METADATA_FREEZE_SOURCES).toEqual(EXIT_AUTH_METADATA_SOURCES.map(source=>({
   relation:source.relation,identity:source.relation,dependencies:[source.relation],
   lookup:`SELECT source.organization_id FROM jsonb_populate_record(NULL::${source.relation},$1) source`,
  })))
  expect(EXIT_AUTH_METADATA_EXPECTED_ACLS).toHaveLength(23)
  expect(EXIT_AUTH_METADATA_EXPECTED_ACLS.every(row=>row.privilege_type==='SELECT'&&!row.is_grantable&&row.rolname==='nzila_auth_exit_catalogue_reader')).toBe(true)
 })
 it('independently refuses missing, duplicated or weakened physical auth RLS facets',()=>{
  const expected=EXIT_AUTH_METADATA_SOURCES.map(source=>({schema:'user_management',table:source.table,kind:'r',relispartition:false,relrowsecurity:true,relforcerowsecurity:true,closed_owner:true}))
  expect(institutionExitAuthMetadataRelationViolations(expected)).toEqual([])
  expect(institutionExitAuthMetadataRelationViolations(expected.slice(1))).not.toEqual([])
  expect(institutionExitAuthMetadataRelationViolations([expected[0],expected[0]])).not.toEqual([])
  for(const key of ['relrowsecurity','relforcerowsecurity','closed_owner'])expect(institutionExitAuthMetadataRelationViolations([{...expected[0],[key]:false},expected[1]])).not.toEqual([])
  expect(institutionExitAuthMetadataRelationViolations([{...expected[0],kind:'v'},expected[1]])).not.toEqual([])
 })
})
