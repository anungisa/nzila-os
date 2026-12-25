/** Positive multi-organization fixture sessions. Unlike substitution probes,
 * every selection uses the real endpoint and its rotated, database-bound session. */
import {request,expect,type APIRequestContext,type Page} from '@playwright/test'
import {loginRuntimeRequest} from './runtime-auth'
import {honouringRateLimits} from './rate-limit-client'
import {CANONICAL_ORGANIZATION_AUTHORITY} from '../../lib/auth/organization-authority'
export async function selectRuntimeOrganization(context:APIRequestContext,organizationId:string){
 const before=await context.storageState(),response=await context.post('/api/organizations/switch',{data:{organizationId}})
 expect(response.status(),'actual canonical organization selection').toBe(200)
 expect(await response.json()).toMatchObject({activeOrganizationId:organizationId,organizationAuthority:CANONICAL_ORGANIZATION_AUTHORITY})
 const after=await context.storageState(),old=before.cookies.find(cookie=>cookie.name==='nzila_session'),selected=after.cookies.find(cookie=>cookie.name==='nzila_session')
 expect(selected?.value).toBeTruthy();expect(selected?.value).not.toBe(old?.value)
 return after
}
export async function runtimeRequestInOrganization(userId:string,organizationId:string){
 const baseURL=process.env.PLAYWRIGHT_BASE_URL??''
 const origin=new URL(baseURL)
 if(origin.protocol!=='http:'||!['127.0.0.1','localhost'].includes(origin.hostname)||process.env.QA_TEST_ENV!=='true'||process.env.UE_CANONICAL_BOOTSTRAP_V2!=='1')throw Error('Owned canonical loopback fixture required')
 const context=honouringRateLimits(await request.newContext({baseURL,extraHTTPHeaders:{'user-agent':'ue-real-organization-qualification'}}))
 try{await loginRuntimeRequest(context,userId);await selectRuntimeOrganization(context,organizationId);return context}catch(error){await context.dispose();throw error}
}
export async function loginRuntimePageInOrganization(page:Page,userId:string,organizationId:string){
 const context=await runtimeRequestInOrganization(userId,organizationId)
 try{await page.context().addCookies((await context.storageState()).cookies)}finally{await context.dispose()}
}
