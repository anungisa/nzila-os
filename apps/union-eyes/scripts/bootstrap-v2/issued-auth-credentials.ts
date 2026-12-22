/** Qualification-only, synchronous in-memory observations. Values are never
 * returned as evidence, persisted or added to an auth/load result. */
export type CredentialObserver=(value:string)=>void
export function observeIssuedCookieHeaders(values:readonly string[],observe?:CredentialObserver){
 if(!observe)return
 for(const header of values){
  if(!header)continue
  observe(header)
  const pair=header.split(';',1)[0],separator=pair.indexOf('=')
  if(separator>=0){observe(pair);const value=pair.slice(separator+1);if(value)observe(value)}
 }
}
export function observeIssuedChallenge(body:unknown,observe?:CredentialObserver){
 if(!observe||!body||typeof body!=='object'||Array.isArray(body))return
 for(const field of ['mfaChallengeToken','challengeToken'] as const){
  const value=(body as Record<string,unknown>)[field];if(typeof value==='string'&&value)observe(value)
 }
}
export function observeFetchIssuedCredentials(response:Response,body:unknown,observe?:CredentialObserver){
 if(!observe)return
 const headers=typeof response.headers.getSetCookie==='function'?response.headers.getSetCookie():[response.headers.get('set-cookie')].filter((value):value is string=>Boolean(value))
 observeIssuedCookieHeaders(headers,observe);observeIssuedChallenge(body,observe)
}
/** Deadline covers headers and body alike. A timed-out observation never runs
 * a late callback after the caller has finalized its confidentiality evidence. */
export async function boundedCredentialObservation<T>(work:Promise<T>,milliseconds=3000):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined
 try{return await Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('ISSUED_AUTH_OBSERVATION_DEADLINE')),milliseconds)})])}
 finally{if(timer)clearTimeout(timer)}
}
export async function observeBrowserIssuedCredentials(response:{headersArray():Promise<{name:string;value:string}[]>;url():string;json():Promise<unknown>},observe?:CredentialObserver){
 if(!observe)return
 observeIssuedCookieHeaders((await boundedCredentialObservation(response.headersArray())).filter(header=>header.name.toLowerCase()==='set-cookie').map(header=>header.value),observe)
 if(['/api/auth/login','/api/auth/mfa/challenge','/api/auth/invite/accept'].includes(new URL(response.url()).pathname)){
  // JSON decode failure carries no body text. Header observations survive it.
  let body:unknown;try{body=await boundedCredentialObservation(response.json())}catch{throw Error('ISSUED_AUTH_RESPONSE_UNOBSERVED')}
  observeIssuedChallenge(body,observe)
 }
}
export function observeBrowserCookieValues(cookies:readonly {name:string;value:string}[],observe?:CredentialObserver){
 if(!observe)return
 for(const cookie of cookies)if(cookie.value){observe(cookie.value);observe(cookie.name+'='+cookie.value)}
}

/** Teardown owns the final deadline. A body that needs context.close to settle
 * cannot prevent that close, and incomplete observation cannot qualify. */
export async function closeCredentialObservedContext(input:{pending:Set<Promise<void>>;cookies():Promise<void>;close():Promise<void>;observationFailed():void;deadlineMs?:number}){
 let failed=false
 try{await boundedCredentialObservation(Promise.all([...input.pending]),input.deadlineMs??5000);await boundedCredentialObservation(input.cookies(),input.deadlineMs??3000)}
 catch{failed=true;input.observationFailed()}
 finally{
  await boundedCredentialObservation(input.close(),10000)
  try{await boundedCredentialObservation(Promise.all([...input.pending]),input.deadlineMs??5000)}catch{failed=true;input.observationFailed()}
 }
 if(failed)throw Error('CREDENTIAL_OBSERVATION_INCOMPLETE_CONTEXT_CLOSED')
}
