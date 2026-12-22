import {afterEach,describe,expect,it,vi} from 'vitest'
import {closeCredentialObservedContext,observeBrowserCookieValues,observeBrowserIssuedCredentials,observeFetchIssuedCredentials} from './issued-auth-credentials'
import {login} from './authenticated-casework-load'
import {runNextHttpSmoke} from './next-http-smoke'
afterEach(()=>vi.unstubAllGlobals())
describe('issued authentication credential observations stay in memory',()=>{
 it('observes full Set-Cookie, cookie pairs, bare values and both actual challenge fields without altering evidence',()=>{
  const values:string[]=[],body={mfaChallengeToken:'actual-mfa-response-value',challengeToken:'actual-invitation-challenge'}
  const response=new Response(JSON.stringify(body),{headers:{'set-cookie':'nzila_session=actual-issued-cookie; HttpOnly; Path=/'}})
  observeFetchIssuedCredentials(response,body,value=>values.push(value))
  expect(values).toEqual(expect.arrayContaining(['nzila_session=actual-issued-cookie; HttpOnly; Path=/','nzila_session=actual-issued-cookie','actual-issued-cookie',body.mfaChallengeToken,body.challengeToken]))
  expect(body).toEqual({mfaChallengeToken:'actual-mfa-response-value',challengeToken:'actual-invitation-challenge'})
 })
 it('observes actual browser response headers before body failures and all live jar values without persisting them',async()=>{
  const values:string[]=[],observe=(value:string)=>values.push(value)
  await expect(observeBrowserIssuedCredentials({url:()=> 'http://127.0.0.1:43210/api/auth/login',
   headersArray:async()=>[{name:'Set-Cookie',value:'nzila_session=browser-issued-value; HttpOnly'}],json:async()=>{throw Error('Non-JSON failed response')}},observe)).rejects.toThrow('ISSUED_AUTH_RESPONSE_UNOBSERVED')
  observeBrowserCookieValues([{name:'nzila_session',value:'live-jar-value'}],observe)
  expect(values).toEqual(expect.arrayContaining(['nzila_session=browser-issued-value; HttpOnly','browser-issued-value','live-jar-value','nzila_session=live-jar-value']))
  await observeBrowserIssuedCredentials({url:()=> 'http://127.0.0.1:43210/api/auth/invite/accept',headersArray:async()=>[],json:async()=>({challengeToken:'real-browser-challenge'})},observe)
  expect(values).toContain('real-browser-challenge')
 })
 it('does not swallow a failing observer callback',async()=>{
  await expect(observeBrowserIssuedCredentials({url:()=> 'http://127.0.0.1:43210/api/auth/login',headersArray:async()=>[],json:async()=>({mfaChallengeToken:'issued'})},()=>{throw Error('INSPECTION_REFUSED')})).rejects.toThrow('INSPECTION_REFUSED')
 })
 it('notifies the actual casework login observer of unexpected issued headers and challenge before status assertions fail',async()=>{
  const values:string[]=[]
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({mfaChallengeToken:'unexpected-real-challenge'}),{status:500,headers:{'set-cookie':'nzila_session=unexpected-issued-cookie; HttpOnly'}})))
  await expect(login('http://127.0.0.1:43210',{id:'owned',email:'owned@example.invalid'},'password','JBSWY3DPEHPK3PXP','11111111-1111-4111-8111-111111111111',undefined,value=>values.push(value))).rejects.toThrow('OWNED_LOGIN_FAILED')
  expect(values).toEqual(expect.arrayContaining(['unexpected-real-challenge','unexpected-issued-cookie']))
 })
 it('notifies the actual ordinary HTTP smoke observer before its first unexpected response can throw',async()=>{
  const values:string[]=[]
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({challengeToken:'unexpected-smoke-challenge'}),{status:500,headers:{'set-cookie':'nzila_session=unexpected-smoke-cookie; HttpOnly'}})))
  await expect(runNextHttpSmoke('http://127.0.0.1:43210',{} as never,{actor:'owned',administrator:'admin',password:'password',organizations:[],mfaSecret:'JBSWY3DPEHPK3PXP'} as never,[],{cronSecret:'c'.repeat(64),observeCredential:value=>values.push(value)})).rejects.toThrow('public-version: HTTP 500')
  expect(values).toEqual(expect.arrayContaining(['unexpected-smoke-challenge','unexpected-smoke-cookie']))
 })
})


it('bounds a header-complete body that needs context.close, attempts real teardown, and fails incomplete credential observation',async()=>{
 let settle:(()=>void)|undefined,closed=false,failures=0
 const pending=new Set<Promise<void>>([new Promise<void>(resolve=>{settle=resolve})])
 await expect(closeCredentialObservedContext({pending,cookies:async()=>{},close:async()=>{closed=true;settle?.()},observationFailed:()=>{failures++},deadlineMs:20})).rejects.toThrow('CREDENTIAL_OBSERVATION_INCOMPLETE_CONTEXT_CLOSED')
 expect(closed).toBe(true);expect(failures).toBeGreaterThan(0)
})
