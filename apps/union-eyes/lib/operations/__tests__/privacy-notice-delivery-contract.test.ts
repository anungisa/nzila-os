import { generateKeyPairSync, sign, randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { privacyReceiptTranscript, verifyPrivacyDeliveryReceipt, privacyDeliveryPlanSchema, privacyReceiptChronologyValid } from '../privacy-notice-delivery-contract'
import { configuredPrivacyNoticeProvider } from '../privacy-notice-provider'
const keys=generateKeyPairSync('ed25519'),spki=keys.publicKey.export({type:'spki',format:'der'}).toString('base64')
const binding={organizationId:randomUUID(),noticeId:randomUUID(),assessmentVersionId:randomUUID(),planVersionId:randomUUID(),providerId:'fixture-provider',recipientId:'fixture-group',contentDigest:'a'.repeat(64)}
const unsigned={schema:'ue.privacy-delivery-receipt.v1' as const,...binding,receiptId:'fixture-receipt',deliveredAt:new Date().toISOString(),status:'delivered' as const}
const receipt={...unsigned,signature:sign(null,Buffer.from(privacyReceiptTranscript(unsigned)),keys.privateKey).toString('base64')}
afterEach(()=>vi.unstubAllEnvs())
it('binds provider receipt to every organization, notice, policy, assessment, recipient and content field',()=>{
 expect(verifyPrivacyDeliveryReceipt(receipt,binding,spki)).toEqual(receipt)
 for(const key of Object.keys(binding) as Array<keyof typeof binding>)expect(verifyPrivacyDeliveryReceipt(receipt,{...binding,[key]:key.endsWith('Id')?randomUUID():'b'.repeat(64)},spki)).toBeNull()
 expect(verifyPrivacyDeliveryReceipt({...receipt,status:'accepted'},binding,spki)).toBeNull()
 expect(verifyPrivacyDeliveryReceipt({...receipt,signature:'A'.repeat(86)+'=='},binding,spki)).toBeNull()
 expect(verifyPrivacyDeliveryReceipt(receipt,binding,generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).toString('base64'))).toBeNull()
})
it('refuses duplicate recipient routes and non-Ed25519 verification identities',()=>{
 const route={recipientKind:'affected_individuals' as const,recipientScope:'Exact independent recipient population',recipientId:'fixture-group'}
 const plan={schema:'ue.privacy-delivery-plan.v1',organizationId:binding.organizationId,incidentId:randomUUID(),assessmentVersionId:binding.assessmentVersionId,assessmentSha256:'a'.repeat(64),providerId:binding.providerId,origin:'https://notices.example.invalid',publicKeySpki:spki,maxAttempts:3,routes:[route]}
 expect(privacyDeliveryPlanSchema.safeParse(plan).success).toBe(true)
 expect(privacyDeliveryPlanSchema.safeParse({...plan,routes:[route,route]}).success).toBe(false)
 expect(privacyDeliveryPlanSchema.safeParse({...plan,origin:'https://notices.example.invalid/path'}).success).toBe(false)
 expect(privacyDeliveryPlanSchema.safeParse({...plan,publicKeySpki:'not a key'}).success).toBe(false)
})
it('rejects provider chronology before any approval, in the future or with an unknown approval clock',()=>{
 const deliveredAt='2026-12-16T12:00:00.000Z',r={...receipt,deliveredAt},now=Date.parse('2026-12-16T12:01:00.000Z')
 expect(privacyReceiptChronologyValid(r,['2026-12-16T11:59:00.000Z'],now)).toBe(true)
 expect(privacyReceiptChronologyValid(r,['2026-12-16T12:00:01.000Z'],now)).toBe(false)
 expect(privacyReceiptChronologyValid(r,[null],now)).toBe(false)
 expect(privacyReceiptChronologyValid(r,['2026-12-16T11:59:00.000Z'],now-120000)).toBe(false)
})
it('never activates transport from an absent flag, refuses redirects and binds HTTP paths and idempotency to the fixed server configuration',async()=>{
 vi.stubEnv('UE_PRIVACY_NOTICE_DELIVERY_ENABLED','0');expect(configuredPrivacyNoticeProvider()).toBeNull()
 vi.stubEnv('UE_PRIVACY_NOTICE_DELIVERY_ENABLED','1');vi.stubEnv('UE_PRIVACY_NOTICE_PROVIDER_ID',binding.providerId);vi.stubEnv('UE_PRIVACY_NOTICE_PROVIDER_ORIGIN','https://notices.example.invalid');vi.stubEnv('UE_PRIVACY_NOTICE_PROVIDER_TOKEN','x'.repeat(32))
 const fetcher=vi.fn<typeof fetch>(async()=>new Response(JSON.stringify(receipt),{status:200,headers:{'content-type':'application/json'}}))
 const provider=configuredPrivacyNoticeProvider(fetcher)!
 expect(await provider.read(binding)).toEqual(receipt)
 expect(fetcher.mock.calls[0][0]).toBe('https://notices.example.invalid/v1/privacy-notices/'+binding.organizationId+'/'+binding.noticeId)
 await provider.send({...binding,content:'Synthetic approved notice content'})
 expect(fetcher.mock.calls[1][1]).toMatchObject({redirect:'error',headers:{'idempotency-key':binding.noticeId}})
})
it('bounds readback bytes and refuses a provider acknowledgment as proof',async()=>{
 vi.stubEnv('UE_PRIVACY_NOTICE_DELIVERY_ENABLED','1');vi.stubEnv('UE_PRIVACY_NOTICE_PROVIDER_ID',binding.providerId);vi.stubEnv('UE_PRIVACY_NOTICE_PROVIDER_ORIGIN','https://notices.example.invalid');vi.stubEnv('UE_PRIVACY_NOTICE_PROVIDER_TOKEN','x'.repeat(32))
 await expect(configuredPrivacyNoticeProvider(async()=>new Response('x'.repeat(16385)))!.read(binding)).rejects.toThrow('RESPONSE_INVALID')
 const acknowledgment={status:'accepted',noticeId:binding.noticeId};expect(verifyPrivacyDeliveryReceipt(acknowledgment,binding,spki)).toBeNull()
})
