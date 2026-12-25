import { expect, it } from 'vitest'
import { instrumentContentProblem } from './instrument-content'
import { privateAuthorTransitionKey } from './private-author-transition-key'

it('reserves private handover shape and acceptance receipts at the generic content boundary',()=>{
 const namespace='privacy-notification.11111111-1111-4111-8111-111111111111',key=privateAuthorTransitionKey(namespace)
 const content={schema:'ue.private-author-transition.v1',organizationId:'11111111-1111-4111-8111-111111111111',instrumentKey:namespace,newAuthorId:'nominee',
  predecessor:{versionId:'22222222-2222-4222-8222-222222222222',version:1,contentSha256:'a'.repeat(64)},historicalReferences:[],purpose:'Exact private metadata author handover',
  disclosure:'exact_predecessor_and_declared_history',notBefore:'2026-12-16T00:00:00.000Z',expiresAt:'2026-12-17T00:00:00.000Z'}
 expect(instrumentContentProblem('policy',key,content)).toBeNull()
 expect(instrumentContentProblem('interpretation',key,content)).not.toBeNull()
 expect(instrumentContentProblem('policy',key,{...content,disclosure:'all_history'})).not.toBeNull()
 expect(instrumentContentProblem('policy',key,{...content,grantsAuthority:true})).not.toBeNull()
 expect(instrumentContentProblem('policy','private-author-transition.unbound',content)).not.toBeNull()
 expect(instrumentContentProblem('policy','private-author-acceptance.22222222-2222-4222-8222-222222222222',{})).toMatch(/personal nominee acceptance endpoint/)
})
