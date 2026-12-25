import { z } from 'zod'
export const PRIVATE_AUTHOR_TRANSITION_PREFIX = 'private-author-transition.'
export const PRIVATE_AUTHOR_ACCEPTANCE_PREFIX = 'private-author-acceptance.'
export const PRIVATE_AUTHOR_ACCEPTANCE_MODE = 'private_author_acceptance' as const
const uuid = z.guid(), digest = z.string().regex(/^[a-f0-9]{64}$/)
const principal = z.string().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f]+$/)
const namespace = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,99}$/)
export const privateAuthorTransitionSchema = z.strictObject({
  schema: z.literal('ue.private-author-transition.v1'), organizationId: uuid, instrumentKey: namespace, newAuthorId: principal,
  predecessor: z.strictObject({ versionId: uuid, version: z.number().int().min(1), contentSha256: digest }),
  historicalReferences: z.array(z.strictObject({ versionId: uuid, contentSha256: digest })).max(16).refine(rows => new Set(rows.map(r => r.versionId)).size === rows.length),
  purpose: z.string().trim().min(10).max(1000), disclosure: z.literal('exact_predecessor_and_declared_history'),
  notBefore: z.iso.datetime({ offset: true }), expiresAt: z.iso.datetime({ offset: true }),
}).superRefine((p,c) => { const start=Date.parse(p.notBefore),end=Date.parse(p.expiresAt)
  if(end<=start||end-start>86400000)c.addIssue({code:'custom',message:'Handover acceptance and first append must occur within a finite 24-hour window'})
  if(p.instrumentKey.startsWith(PRIVATE_AUTHOR_TRANSITION_PREFIX)||p.instrumentKey.startsWith(PRIVATE_AUTHOR_ACCEPTANCE_PREFIX))c.addIssue({code:'custom',message:'A handover cannot hand over its own control namespace'})
})
export const privateAuthorAcceptanceSchema = z.strictObject({
  schema:z.literal('ue.private-author-acceptance.v1'),organizationId:uuid,instrumentKey:namespace,transitionVersionId:uuid,
  transitionContentSha256:digest,newAuthorId:principal,acceptedAt:z.iso.datetime({offset:true}),grantsAuthority:z.literal(false),
})

/** Browser-safe shape gate. The canonical server and physical guard also verify the exact hashed namespace key. */
export function privateAuthorContentProblem(kind:string,key:string,content:unknown):string|null {
 if(key.startsWith(PRIVATE_AUTHOR_ACCEPTANCE_PREFIX))return 'Private author acceptance receipts require the personal nominee acceptance endpoint.'
 if(!key.startsWith(PRIVATE_AUTHOR_TRANSITION_PREFIX))return null
 return kind==='policy'&&/^private-author-transition\.[a-f0-9]{64}$/.test(key)&&privateAuthorTransitionSchema.safeParse(content).success
  ?null:'Private author transitions require an exact policy namespace, predecessor digest, nominee and finite disclosure plan.'
}
