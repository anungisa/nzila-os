'use client'
import { useRef, useState, type FormEvent } from 'react'
import { useAuth } from '@nzila/platform-auth/entra/client'
import { z } from 'zod'
import { proofRecoveryRequestBody, type ProofRecoveryInput } from '@/lib/audit/decision-proof-recovery-contract'

const obligation = z.object({ decisionId: z.guid(), claimId: z.guid(), status: z.enum(['pending','processing','settled','quarantined']),
  envelopeDigest: z.string().regex(/^[a-f0-9]{64}$/), failureCode: z.string().regex(/^[A-Z0-9_]{1,96}$/).nullable(), failureClass: z.enum(['transient_provider','signing_key_unavailable','transient_ledger','unknown_exhausted','authentication_authority_failure','immutable_envelope_conflict','provider_object_mismatch','historical_authenticity_failure','permanent_or_prohibited']),
  recoveryGeneration: z.number().int().nonnegative(), attempts: z.number().int().nonnegative(), lifetimeAttempts: z.number().int().nonnegative(),
  generationBudget: z.number().int().positive(), eligible: z.boolean(), requiredPurpose: proofRecoveryRequestBody.shape.purpose.nullable(),
  recoveryMode: z.enum(['resettle','verify_existing']).nullable(), activeRecoveryId: z.guid().nullable() })
const listing = z.object({ obligations: z.array(obligation).max(100), next: z.guid().nullable() })
const requestSchema = z.object({ id: z.guid(), approvalRequestId: z.guid(), baseGeneration: z.number().int().nonnegative().optional(), state: z.enum(['awaiting_approval','approved','admitted','rejected','expired']).optional() })
const signingSource=z.object({vaultOrigin:z.string().url().max(255),providerVersion:z.string().regex(/^[a-f0-9]{32}$/)})
const detail = z.object({ recoveryEnabled: z.boolean().default(false), obligation, requests: z.array(requestSchema).max(100),
  custody:z.object({state:z.enum(['disabled','absent','prepared','stored','settled','unavailable']),providerVerification:z.literal('not_checked'),ledgerOrphanPossible:z.boolean(),originalSigningIdentity:signingSource.optional(),receiptSigningIdentity:signingSource.optional(),preparedIntentSha256:z.string().regex(/^[a-f0-9]{64}$/).optional()}).optional(),
  history: z.array(z.object({ generation: z.number().int(), event: z.enum(['original_snapshot','claimed','pending','settled','quarantined','recovery_admitted']), status: obligation.shape.status, attempts: z.number().int(), failureCode: z.string().regex(/^[A-Z0-9_]{1,96}$/).nullable().optional() })).max(200),
  policy: z.object({ versionId: z.guid() }).nullable(), outstandingVerification: z.array(z.enum(['current_recovery_authority','original_immutable_producer','signature_and_chain','exact_provider_content_and_policy'])).max(4) })
const labels = {
 en: { transient_provider:'Provider unavailable',signing_key_unavailable:'Signing key unavailable',transient_ledger:'Ledger unavailable',unknown_exhausted:'Unclassified exhausted budget — existing receipt verification only',authentication_authority_failure:'Authentication or authority failure',immutable_envelope_conflict:'Immutable evidence conflict',provider_object_mismatch:'Provider object mismatch',historical_authenticity_failure:'Historical authenticity failure',permanent_or_prohibited:'Permanent or prohibited recovery',current_recovery_authority:'Current recovery authority',original_immutable_producer:'Original immutable obligation',signature_and_chain:'Signature and evidence chain',exact_provider_content_and_policy:'Exact provider content and retention policy',original_snapshot:'Original recorded snapshot',claimed:'Lease claimed',pending:'Pending',settled:'Settled',quarantined:'Quarantined',recovery_admitted:'Recovery admitted',awaiting_approval:'Awaiting independent approval',approved:'Approved',admitted:'Admitted',rejected:'Rejected',expired:'Expired' },
 fr: { transient_provider:'Fournisseur indisponible',signing_key_unavailable:'Clé de signature indisponible',transient_ledger:'Registre indisponible',unknown_exhausted:'Budget épuisé non classé — vérification d’un reçu existant uniquement',authentication_authority_failure:'Échec d’authentification ou d’autorité',immutable_envelope_conflict:'Conflit de preuve immuable',provider_object_mismatch:'Objet du fournisseur non conforme',historical_authenticity_failure:'Échec d’authenticité historique',permanent_or_prohibited:'Rétablissement permanent ou interdit',current_recovery_authority:'Autorité actuelle de rétablissement',original_immutable_producer:'Obligation originale immuable',signature_and_chain:'Signature et chaîne de preuves',exact_provider_content_and_policy:'Contenu exact et politique de conservation du fournisseur',original_snapshot:'État original consigné',claimed:'Bail acquis',pending:'En attente',settled:'Réglé',quarantined:'En quarantaine',recovery_admitted:'Rétablissement admis',awaiting_approval:'Approbation indépendante en attente',approved:'Approuvé',admitted:'Admis',rejected:'Refusé',expired:'Expiré' },
} as const
type Model = z.infer<typeof detail>
type Api = (path: string, body?: unknown) => Promise<unknown>
const copy = {
 en: { title:'Governed proof recovery', note:'A scoped mandate and current independent approval are required. Historical observations confer no signing authority. This screen does not activate settlement.', open:'Review proof obligations', refresh:'Refresh proof evidence', more:'Next page', inspect:'Inspect', empty:'No proof obligations visible under your current authority.', failed:'Proof evidence could not be verified. Refresh before continuing.', loading:'Checking proof evidence…', uncertain:'The result is unconfirmed. Refresh evidence before retrying the same request.', saved:'Recovery operation recorded; review refreshed evidence.', disabled:'Recovery admission is disabled for this environment.', policy:'An adopted recovery policy is required.', propose:'Request independent recovery review', evidence:'Opaque remediation evidence reference', admit:'Admit approved recovery', approval:'Independent approval request', history:'Retained attempt history', pending:'Outstanding verification', immutable:'Original obligation and prior attempts are retained.', eligibility:'Recovery eligible', yes:'Yes', no:'No', generation:'Generation', attempts:'Attempts', lifetime:'Lifetime attempts', phase:{pending:'Pending',processing:'Processing',settled:'Settled',quarantined:'Quarantined'} },
 fr: { title:'Rétablissement gouverné des preuves', note:'Un mandat précis et une approbation indépendante actuelle sont requis. Les observations historiques ne confèrent aucun pouvoir de signature. Cet écran n’active pas le règlement.', open:'Examiner les obligations de preuve', refresh:'Actualiser les preuves', more:'Page suivante', inspect:'Examiner', empty:'Aucune obligation de preuve visible selon votre autorité actuelle.', failed:'Les preuves n’ont pas pu être vérifiées. Actualisez avant de continuer.', loading:'Vérification des preuves…', uncertain:'Le résultat est incertain. Actualisez les preuves avant de réessayer la même demande.', saved:'Opération de rétablissement consignée; examinez les preuves actualisées.', disabled:'L’admission au rétablissement est désactivée dans cet environnement.', policy:'Une politique de rétablissement adoptée est requise.', propose:'Demander un examen indépendant', evidence:'Référence opaque de la preuve corrective', admit:'Admettre le rétablissement approuvé', approval:'Demande d’approbation indépendante', history:'Historique conservé des tentatives', pending:'Vérifications en suspens', immutable:'L’obligation originale et les tentatives antérieures sont conservées.', eligibility:'Rétablissement admissible', yes:'Oui', no:'Non', generation:'Génération', attempts:'Tentatives', lifetime:'Tentatives totales', phase:{pending:'En attente',processing:'En traitement',settled:'Réglé',quarantined:'En quarantaine'} },
} as const
const button = 'min-h-11 rounded border px-3 py-2 disabled:opacity-50'
/** Provider subject is used only to discard client state on account changes, never as server authority. */
export function ProofRecoveryPanel(props: { organizationId: string; french: boolean; api: Api }) {
 const { userId, isLoaded, isSignedIn } = useAuth()
 if (!isLoaded || !isSignedIn || !userId) return null
 return <Workspace key={`${props.organizationId}:${userId}`} {...props} />
}
function Workspace({ french, api }: { organizationId: string; french: boolean; api: Api }) {
 const c = french ? copy.fr : copy.en, l = french ? labels.fr : labels.en, base = '/api/admin/operations/proof-obligations'
 const [page,setPage] = useState<z.infer<typeof listing>|null>(null), [model,setModel] = useState<Model|null>(null)
 const [busy,setBusy] = useState(false), [error,setError] = useState(false), [uncertain,setUncertain] = useState(false), [saved,setSaved] = useState(false)
 const [intent,setIntent] = useState<ProofRecoveryInput|null>(null)
 const pending = useRef(false), epoch = useRef(0), intents = useRef(new Map<string, ProofRecoveryInput>())
 async function perform(work: () => Promise<unknown>, mutation = false) {
  if (pending.current) return
  pending.current=true; setBusy(true); setError(false); setSaved(false)
  const token=++epoch.current
  try { await work(); if (token===epoch.current) { setUncertain(false); setSaved(mutation) } }
  catch { if(token===epoch.current) { setError(true); if(mutation)setUncertain(true) } }
  finally { pending.current=false; if(token===epoch.current)setBusy(false) }
 }
 async function read(id: string) { const value=detail.parse(await api(`${base}/${id}`)); if(value.obligation.decisionId !== id) throw new Error('Proof identity changed'); setModel(value); return value }
 function load(after?: string) { void perform(async()=> { const value=listing.parse(await api(`${base}${after ? `?after=${after}` : ''}`)); setPage(value); setModel(null); setIntent(null) }) }
 function inspect(id: string) { setIntent(intents.current.get(id) ?? null); void perform(()=>read(id)) }
 function propose(event: FormEvent<HTMLFormElement>) {
  event.preventDefault(); if(!model?.policy || !model.obligation.requiredPurpose)return
  const data=new FormData(event.currentTarget), o=model.obligation
  let next: ProofRecoveryInput
  try { next=intent ?? proofRecoveryRequestBody.parse({ operationId:crypto.randomUUID(), envelopeDigest:o.envelopeDigest,baseGeneration:o.recoveryGeneration,
   expectedFailureCode:o.failureCode, policyVersionId:model.policy.versionId,purpose:o.requiredPurpose,evidenceReference:data.get('reference') }) } catch { setError(true); return }
  setIntent(next); intents.current.set(o.decisionId,next)
  void perform(async()=> {
    const receipt=z.object({requestId:z.guid(),approvalRequestId:z.guid(),state:z.enum(['awaiting_approval','approved','admitted','rejected','expired'])}).parse(await api(`${base}/${o.decisionId}/recovery`,next))
    if(receipt.requestId !== next.operationId)throw new Error('Recovery receipt mismatch')
    const current=await read(o.decisionId)
    if(!current.requests.some(r=>r.id===receipt.requestId && r.approvalRequestId===receipt.approvalRequestId))throw new Error('Recovery receipt not observed')
    intents.current.delete(o.decisionId);setIntent(null)
  },true)
 }
 return <section className="space-y-3 rounded border p-3" aria-label={c.title}>
  <h3 className="font-semibold">{c.title}</h3><p>{c.note}</p><p>{c.immutable}</p>
  <button type="button" className={button} disabled={busy} onClick={()=>model ? void perform(()=>read(model.obligation.decisionId)) : load()}>{page ? c.refresh:c.open}</button>
  {busy && <p role="status">{c.loading}</p>}{error && <p role="alert">{c.failed}</p>}{uncertain && <p role="status">{c.uncertain}</p>}{saved && <p role="status">{c.saved}</p>}
  {page && !page.obligations.length && <p>{c.empty}</p>}
  {page && <ul>{page.obligations.map(o=><li key={o.decisionId} className="my-2"><span>{o.decisionId} · {c.phase[o.status]}</span>{' '}<button type="button" className={button} disabled={busy} onClick={()=>inspect(o.decisionId)}>{c.inspect}</button></li>)}</ul>}
  {page?.next && <button type="button" className={button} disabled={busy || uncertain} onClick={()=>load(page.next!)}>{c.more}</button>}
  {model && <>
   <p>{model.obligation.decisionId} · {c.phase[model.obligation.status]} · {l[model.obligation.failureClass]} · {model.obligation.failureCode}</p>
   <p>{c.generation}: {model.obligation.recoveryGeneration} · {c.attempts}: {model.obligation.attempts}/{model.obligation.generationBudget} · {c.lifetime}: {model.obligation.lifetimeAttempts}</p>
   <p>{c.eligibility}: {model.obligation.eligible ? c.yes:c.no}</p>
   {model.custody && <p>{french ? 'Conservation de la preuve' : 'Evidence custody'}: {({
    disabled:french?'Désactivée':'Disabled',absent:french?'Aucune intention conservée':'No retained intent',
    prepared:french?'Intention conservée; objet du fournisseur possible, registre en attente':'Intent retained; provider object possible, ledger pending',
    stored:french?'Reçu immuable conservé; rapprochement du registre requis':'Immutable receipt retained; ledger reconciliation required',
    settled:french?'Reçu et registre conservés':'Receipt and ledger retained',unavailable:french?'État indisponible':'State unavailable',
   })[model.custody.state]}. {french?'Le fournisseur n’a pas été revérifié par cette lecture.':'This read has not reverified the provider.'}</p>}
   {model.custody?.originalSigningIdentity && <p>{french?'Version du signataire original':'Original signer version'}: {model.custody.originalSigningIdentity.providerVersion}</p>}
   {model.custody?.receiptSigningIdentity && <p>{french?'Version du signataire du reçu':'Receipt signer version'}: {model.custody.receiptSigningIdentity.providerVersion}</p>}
   {!model.recoveryEnabled && <p>{c.disabled}</p>}
   {!model.policy && <p>{c.policy}</p>}
   {model.recoveryEnabled && model.policy && model.obligation.eligible && model.obligation.failureCode && model.obligation.requiredPurpose && model.obligation.status==='quarantined' && !model.requests.some(r => (r.baseGeneration ?? 0) === model.obligation.recoveryGeneration && (r.state === 'awaiting_approval' || r.state === 'approved')) && <form onSubmit={propose} aria-label={c.propose} className="space-y-2">
    <label className="block">{c.evidence}<input name="reference" className="w-full rounded border p-2" required minLength={3} maxLength={500} pattern="[A-Za-z0-9][A-Za-z0-9._:/#=\-]*" readOnly={Boolean(intent)} defaultValue={intent?.evidenceReference} /></label>
    <button className={button} disabled={busy || uncertain}>{c.propose}</button>
   </form>}
   <ul>{model.requests.map(r=><li key={r.id}>{c.approval}: {r.approvalRequestId} · {r.state ? l[r.state] : ''}
    {model.recoveryEnabled && r.state==='approved' && <button type="button" className={button} disabled={busy || uncertain} onClick={()=>void perform(async()=> { const receipt=z.object({recoveryAttemptId:z.guid(),decisionId:z.guid()}).parse(await api(`${base}/${model.obligation.decisionId}/recovery/${r.id}/admit`,{})); if(receipt.recoveryAttemptId!==r.id || receipt.decisionId!==model.obligation.decisionId)throw new Error('Recovery receipt mismatch'); const current=await read(model.obligation.decisionId); if(!current.requests.some(row=>row.id===r.id && row.state==='admitted'))throw new Error('Recovery admission not observed') },true)}>{c.admit}</button>}
   </li>)}</ul>
   <h4>{c.history}</h4><ol>{model.history.map((h,i)=><li key={i}>{c.generation}: {h.generation} · {l[h.event]} · {c.phase[h.status]} · {c.attempts}: {h.attempts} · {h.failureCode}</li>)}</ol>
   <h4>{c.pending}</h4><ul>{model.outstandingVerification.map((item,i)=><li key={i}>{l[item]}</li>)}</ul>
  </>}
 </section>
}
