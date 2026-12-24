'use client'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { dataClassName } from '@/lib/retention/data-class-words'
const receipt = z.object({id:z.uuid(),dataClass:z.enum(['import_held_source','inbound_payload']),eligible:z.number().int().min(0).max(100),disposed:z.number().int().min(0).max(100),held:z.number().int().min(0).max(100)})
const batch = z.object({operationId:z.uuid(),receipts:z.array(receipt).length(2),replayed:z.boolean(),maximumPrimaryRowsPerClass:z.literal(100),fullPopulationReconciled:z.literal(false),requiresNextBatch:z.boolean(),cryptographicErasure:z.literal(false)})
export function RetentionBatchPanel({api,french}:{api:(path:string,body?:unknown)=>Promise<unknown>;french:boolean}) {
 const [result,setResult]=useState<z.infer<typeof batch>|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false)
 const [schedule,setSchedule]=useState<Array<{id:string;retainDays:number|null;source:string;primaryDispositionImplemented:boolean;scopedDispositionAdapters?:string[]}>>([])
 const nonce=useRef(''),pending=useRef(false),live=useRef(true)
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
 const c=french?{title:'Disposition primaire bornée',run:'Exécuter un lot borné',retry:'Relire ou reprendre le même lot',next:'Préparer un nouveau lot',note:'Au plus 100 lignes primaires par classe prise en charge. Les copies externes, les classes sans adaptateur, la suppression et l’effacement cryptographique ne sont pas exécutés.',failed:'Résultat non confirmé. Réessayez avec le même identifiant.',recorded:'Lot enregistré; la réconciliation de toutes les classes et copies reste distincte.',held:'Conservé sous gel',expired:'Expiré',eligible:'Examiné'}:{title:'Bounded primary disposition',run:'Run bounded batch',retry:'Read back or retry the same batch',next:'Prepare another batch',note:'At most 100 primary rows per supported class. External copies, classes without an adapter, deletion and cryptographic erasure are not executed.',failed:'Outcome unconfirmed. Retry using the same identity.',recorded:'Batch recorded; reconciliation of every class and copy remains separate.',held:'Held',expired:'Expired',eligible:'Examined'}
 async function run(){
  if(pending.current)return;pending.current=true;setBusy(true);setError(false)
  if(!nonce.current)nonce.current=crypto.randomUUID()
  const expected=nonce.current
  try{const value=batch.parse(await api('/api/admin/retention',{operationId:expected}));if(value.operationId!==expected||new Set(value.receipts.map(r=>r.dataClass)).size!==2||value.receipts.some(r=>r.eligible!==r.disposed+r.held))throw Error('receipt mismatch');if(live.current)setResult(value)}
  catch{if(live.current){setError(true);setResult(null)}}finally{pending.current=false;if(live.current)setBusy(false)}
 }
 return <section aria-label={c.title} className="space-y-3 rounded border p-4"><h2>{c.title}</h2><p>{c.note}</p>
  <button type="button" className="min-h-11 rounded border px-3 py-2" disabled={busy} onClick={()=>void api('/api/admin/retention').then(value=>{const parsed=z.object({schedule:z.object({classes:z.array(z.object({id:z.string(),retainDays:z.number().int().nullable(),source:z.string(),primaryDispositionImplemented:z.boolean(),scopedDispositionAdapters:z.array(z.string()).optional()})).max(8)})}).parse(value);if(live.current)setSchedule(parsed.schedule.classes)}).catch(()=>{if(live.current)setError(true)})}>{french?'Lire le calendrier de conservation':'Read retention schedule'}</button>
  {schedule.length>0&&<table><caption>{french?'Calendrier adopté et capacités réelles':'Adopted schedule and actual capabilities'}</caption><thead><tr><th>{french?'Classe':'Class'}</th><th>{french?'Jours':'Days'}</th><th>{french?'Disposition primaire':'Primary disposition'}</th></tr></thead><tbody>{schedule.map(row=><tr key={row.id}><td>{dataClassName(row.id,french)}</td><td>{row.retainDays??(french?'Adoption requise':'Adoption required')}</td><td>{row.primaryDispositionImplemented?(french?'Expiration prise en charge':'Expiry supported'):row.scopedDispositionAdapters?.length?(french?'Disposition gouvernée et ciblée':'Scoped governed disposition'):(french?'Conservé; aucun adaptateur':'Retained; no adapter')}</td></tr>)}</tbody></table>}
  {!result&&<button type="button" disabled={busy} className="min-h-11 rounded border px-3 py-2" onClick={()=>void run()}>{error?c.retry:c.run}</button>}
  {error&&<p role="alert">{c.failed}</p>}{result&&<><p role="status">{c.recorded}</p><ul>{result.receipts.map(r=><li key={r.id}>{dataClassName(r.dataClass,french)}: {c.eligible} {r.eligible}; {c.expired} {r.disposed}; {c.held} {r.held}</li>)}</ul><button type="button" className="min-h-11 rounded border px-3 py-2" onClick={()=>{nonce.current='';setResult(null)}}>{c.next}</button></>}
 </section>
}
