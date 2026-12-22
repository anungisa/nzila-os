/** Source/PGlite tests do not establish native PostgreSQL qualification. */
import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
import type {V2Plan} from './source'
import {currentSecurityPrograms} from '../../../../tooling/scripts/lib/union-eyes-current-security-programs'
import {currentFunctionDeclarationSignatures,projectCurrentCompilerSecurity} from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import {currentEnterpriseWorkflowGuards} from '../../db/auth/enterprise-workflow-guards'
import {registeredSecurityCompanions} from '../../db/auth/security-companions'
import {SSO_PROVIDER_CURRENT_GUARD} from '../../db/auth/sso-provider-current-authority'
import {projectSourcePhysicalTriggers} from './physical-trigger-source'

const plan=JSON.parse(readFileSync(new URL('../../../../docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json',import.meta.url),'utf8')) as V2Plan
const signature='public.ue_sso_provider_current_fence()'
describe('SSO current provider constructor has one additive creation owner',()=>{
 it('keeps the physical descriptor and emits the function only from its registered companion in both ordered and flattened sources',async()=>{
  const contracts=currentEnterpriseWorkflowGuards(plan.tables)
  expect(contracts).toContain(SSO_PROVIDER_CURRENT_GUARD)
  const programs=currentSecurityPrograms(plan,{postgresMajor:16})
  const declarations=async(sql:readonly string[])=>(await Promise.all(sql.map(currentFunctionDeclarationSignatures))).flat().filter(value=>value===signature)
  expect(await declarations(programs.preCompanionGuards)).toEqual([])
  expect(await declarations(programs.postCompanionGuards)).toEqual([])
  expect(await declarations(programs.guardFunctions)).toEqual([])
  expect(await declarations(programs.companions)).toEqual([signature])
  expect(await declarations([...programs.preCompanionGuards,...programs.companions,...programs.postCompanionGuards])).toEqual([signature])
  expect(await declarations([...programs.companions,...programs.guardFunctions])).toEqual([signature])
 })
 it('retains exact source/physical verification and the strict refuse-existing companion rather than replacing or adopting a body',async()=>{
  const companion=registeredSecurityCompanions(plan.tables).find(entry=>entry.id===SSO_PROVIDER_CURRENT_GUARD.securityCompanionId)!
  const sql=companion.compile(),projection=await projectCurrentCompilerSecurity([sql])
  expect(sql).toContain('SSO_CURRENT_EXISTING_SOURCE_RECONCILIATION_REQUIRED')
  expect(sql).not.toMatch(/CREATE\s+OR\s+REPLACE/i)
  expect(projection.functions.map(fn=>fn.signature)).toEqual([signature])
  expect(projection.functions[0]).toMatchObject({owner:'ue_v2_owner',definer:false,executeAcl:[{role:'ue_v2_owner',grantable:false}]})
  const triggers=await projectSourcePhysicalTriggers([SSO_PROVIDER_CURRENT_GUARD],[sql],{'public.sso_providers':'ue_v2_owner'})
  expect(triggers).toHaveLength(1)
  expect(triggers[0]).toMatchObject({schema:'public',table_name:'sso_providers',name:'ue_sso_provider_current_change',function_name:'ue_sso_provider_current_fence',tgtype:27})
 })
})
