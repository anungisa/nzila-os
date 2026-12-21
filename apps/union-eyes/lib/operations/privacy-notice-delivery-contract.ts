import { createPublicKey, verify } from 'node:crypto'
import { z } from 'zod'
import { requiredRecipientSchema, recipientObligationKey } from './privacy-notification-assessment'
export const PRIVACY_DELIVERY_PREFIX = 'privacy-delivery.'
export const privacyDeliveryKey = (incidentId: string) => PRIVACY_DELIVERY_PREFIX + z.uuid().parse(incidentId)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const privacyDeliveryPlanSchema = z.strictObject({
  schema: z.literal('ue.privacy-delivery-plan.v1'), state:z.enum(['active','revoked']).default('active'), organizationId: z.uuid(), incidentId: z.uuid(),
  assessmentVersionId: z.uuid(), assessmentSha256: digest,
  providerId: z.string().regex(/^[a-z][a-z0-9_.-]{2,99}$/),
  origin: z.url().refine(value => { const u = new URL(value); return u.protocol === 'https:' && u.origin === value && !u.username && !u.password }, 'An exact HTTPS origin is required'),
  publicKeySpki: z.string().min(40).max(1000).refine(value => { try { return createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyType === 'ed25519' } catch { return false } }, 'An Ed25519 public key is required'),
  maxAttempts: z.number().int().min(1).max(12),
  routes: z.array(requiredRecipientSchema.extend({ recipientId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.@+-]{2,199}$/) })).min(1).max(1000),
}).superRefine((value, ctx) => { const keys = value.routes.map(recipientObligationKey); if (new Set(keys).size !== keys.length) ctx.addIssue({ code: 'custom', message: 'Every recipient scope must have exactly one route' }) })
export type PrivacyDeliveryPlan = z.infer<typeof privacyDeliveryPlanSchema>
export const providerReceiptSchema = z.strictObject({ schema: z.literal('ue.privacy-delivery-receipt.v1'),
  organizationId: z.uuid(), noticeId: z.uuid(), assessmentVersionId: z.uuid(), planVersionId: z.uuid(),
  providerId: z.string(), recipientId: z.string(), contentDigest: digest,
  receiptId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.-]{2,199}$/),
  deliveredAt: z.iso.datetime(), status: z.literal('delivered'), signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/) })
export type PrivacyProviderReceipt = z.infer<typeof providerReceiptSchema>
export function privacyReceiptChronologyValid(receipt:PrivacyProviderReceipt,approvals:readonly (string|null)[],now=Date.now()){
 const delivered=Date.parse(receipt.deliveredAt),timestamps=approvals.map(value=>value===null?NaN:Date.parse(value))
 return Number.isFinite(delivered)&&timestamps.length>0&&timestamps.every(time=>Number.isFinite(time)&&time<=delivered)&&delivered<=now
}
export const privacyReceiptTranscript = (r: Omit<PrivacyProviderReceipt, 'signature'>) => JSON.stringify([r.schema,r.organizationId,r.noticeId,r.assessmentVersionId,r.planVersionId,r.providerId,r.recipientId,r.contentDigest,r.receiptId,r.deliveredAt,r.status])
export function verifyPrivacyDeliveryReceipt(value: unknown, expected: Pick<PrivacyProviderReceipt,'organizationId'|'noticeId'|'assessmentVersionId'|'planVersionId'|'providerId'|'recipientId'|'contentDigest'>, publicKeySpki: string): PrivacyProviderReceipt | null {
  const parsed = providerReceiptSchema.safeParse(value)
  if (!parsed.success || Object.entries(expected).some(([k,v]) => parsed.data[k as keyof PrivacyProviderReceipt] !== v)) return null
  try { return verify(null,Buffer.from(privacyReceiptTranscript(parsed.data)),createPublicKey({ key:Buffer.from(publicKeySpki,'base64'),format:'der',type:'spki' }),Buffer.from(parsed.data.signature,'base64')) ? parsed.data : null } catch { return null }
}
