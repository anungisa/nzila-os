'use client'
import { useRef, useState } from 'react'
import { z } from 'zod'
const receipt = z.object({noticeId:z.uuid(),delivery:z.object({status:z.string(),attempts:z.number(),attempt_budget:z.number(),provider_receipt:z.unknown()}).nullable()})
export function PrivacyNoticeDeliveryPanel({base,approved,french,api}:{base:string;approved:boolean;french:boolean;api:(path:string,body?:unknown)=>Promise<unknown>}) {
 const copy=french?{title:'Livraison externe vérifiée',read:'Actualiser la livraison',content:'Texte exact de l’avis approuvé',queue:'Mettre en file chiffrée',dispatch:'Envoyer ou rapprocher le reçu',revoke:'Révoquer la tentative en attente',missing:'Aucune livraison mise en file',failed:'Résultat non confirmé. Actualisez avant de réessayer.',note:'La clôture exige un reçu signé et une relecture indépendante du fournisseur. Une preuve saisie manuellement ne suffit pas.'}:
 {title:'Verified external delivery',read:'Refresh delivery',content:'Exact approved notice text',queue:'Queue encrypted delivery',dispatch:'Send or reconcile receipt',revoke:'Revoke pending delivery',missing:'No queued delivery',failed:'Outcome unconfirmed. Refresh before retrying.',note:'Closure requires a signed receipt and independent provider readback. Manually recorded evidence is insufficient.'}
 const [model,setModel]=useState<z.infer<typeof receipt>|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false),[uncertain,setUncertain]=useState(false)
 const pending=useRef(false),generation=useRef(0)
 const states:Record<string,string>=french?{pending:'En attente',processing:'Traitement en cours',verified:'Reçu vérifié',failed:'Budget épuisé',revoked:'Tentative révoquée'}:{pending:'Pending',processing:'Processing',verified:'Verified receipt',failed:'Budget exhausted',revoked:'Revoked'}
 async function run(body?:unknown){if(pending.current)return;pending.current=true;setBusy(true);setError(false);const ticket=++generation.current
  try{if(body)await api(base,body);const data=receipt.parse(await api(base));if(ticket===generation.current){setModel(data);setUncertain(false)}}catch{setError(true);if(body)setUncertain(true)}finally{pending.current=false;setBusy(false)}}
 return <section className="space-y-2 border-t pt-2" aria-label={copy.title}><h5>{copy.title}</h5><p>{copy.note}</p>
  <button type="button" className="min-h-11 rounded border px-3" disabled={busy} onClick={()=>void run()}>{copy.read}</button>
  {error&&<p role="alert">{copy.failed}</p>}{model&&!model.delivery&&<p>{copy.missing}</p>}
  {model?.delivery&&<p role="status">{states[model.delivery.status]??model.delivery.status} · {model.delivery.attempts}/{model.delivery.attempt_budget}</p>}
  {approved&&model&&!model.delivery&&<form aria-label={copy.queue} className="space-y-2" onSubmit={event=>{event.preventDefault();const data=new FormData(event.currentTarget);void run({action:'queue',content:String(data.get('content'))})}}><label className="block">{copy.content}<textarea name="content" required minLength={20} maxLength={20000} className="w-full rounded border p-2"/></label><button disabled={busy||uncertain} className="min-h-11 rounded border px-3">{copy.queue}</button></form>}
  {model?.delivery&&['pending','processing'].includes(model.delivery.status)&&<button type="button" disabled={busy||uncertain} className="min-h-11 rounded border px-3" onClick={()=>void run({action:'dispatch'})}>{copy.dispatch}</button>}
  {model?.delivery?.status==='failed'&&<button type="button" disabled={busy||uncertain} className="min-h-11 rounded border px-3" onClick={()=>void run({action:'reconcile'})}>{copy.dispatch}</button>}
  {model?.delivery?.status==='pending'&&<button type="button" disabled={busy||uncertain} className="min-h-11 rounded border px-3" onClick={()=>void run({action:'revoke'})}>{copy.revoke}</button>}
 </section>
}
