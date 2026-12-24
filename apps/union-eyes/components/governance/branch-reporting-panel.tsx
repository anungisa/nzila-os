'use client'
import { useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { Action, Area, Check, Field, Form, useProcedureWords } from '@/components/procedure/controls'
import { ScreenFailure, failureLanguage, userFailureText } from '@/lib/client/api-envelope'
import { authorityRequest, field, list, post } from '@/lib/governance/authority-client'
import { BRANCH_REPORTING_POLICY_KEY, branchReportingPolicySchema, branchReportingCohortSchema } from '@/lib/governance/branch-reporting-contract'
const band=z.object({lower:z.number().int(),upper:z.number().int()})
const report=z.object({branchCount:z.literal(22),publicationMonth:z.string(),active:band,resolved:band,honesty:z.string()})
export function BranchReportingPanel({organizationId,userId}:{organizationId:string;userId:string}){
 const t=useProcedureWords(),locale=useLocale(),[busy,setBusy]=useState(false),[feedback,setFeedback]=useState(''),[value,setValue]=useState<z.infer<typeof report>|null>(null)
 const controller=useRef<AbortController|null>(null)
 useEffect(()=>()=>controller.current?.abort(),[])
 async function run(work:(signal:AbortSignal)=>Promise<void>){controller.current?.abort();const request=new AbortController();controller.current=request;setBusy(true);setFeedback('');setValue(null);try{await work(request.signal)}catch(e){if(!request.signal.aborted)setFeedback(userFailureText(e, t('The request was not completed. Check the entries and try again.','La demande n’a pas été menée à terme. Vérifiez les renseignements, puis réessayez.'), failureLanguage(locale)))}finally{if(!request.signal.aborted)setBusy(false)}}
 return <section aria-labelledby="branch-reporting-title" className="space-y-4 rounded border p-4">
  <h2 id="branch-reporting-title" className="text-lg font-semibold">{t('Governed national aggregate','Agrégat national gouverné')}</h2>
  <p>{t('Each branch adopts its exact publication policy through the existing independent approval queue. Publication spends one lifetime release for that branch. A replacement policy, revocation or expiry makes its earlier snapshot unavailable. No recurring, subset or comparison queries.','Chaque section adopte sa politique exacte par la file d’approbation indépendante existante. La publication utilise sa seule diffusion autorisée. Le remplacement, la révocation ou l’expiration rend l’instantané précédent indisponible. Aucune requête récurrente, par sous-ensemble ou comparative.')}</p>
  <p>{t('Primary intakes at publication time; release month does not mean intakes filed during that month. Every nonzero branch cell needs at least 20 intakes and each national cell needs at least 5 contributing branches.','Demandes initiales au moment de publication; le mois de diffusion ne désigne pas les demandes déposées pendant ce mois. Chaque cellule non nulle exige au moins 20 demandes et chaque cellule nationale au moins 5 sections contributrices.')}</p>
  <Form busy={busy} onSubmit={form=>void run(async signal=>{
   const start=new Date(),end=new Date(Math.min(start.getTime()+86400000,Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,1)))
   const content=branchReportingPolicySchema.parse({schema:'ue.branch-reporting-policy.v1',organizationId,publisherUserId:userId,recipientNationalOrganizationId:field(form,'nationalOrg'),recipientUserId:field(form,'recipient'),purpose:'national_governance_oversight',metricSet:'primary_intake_phase_counts_v1',cohortOrganizationIds:list(field(form,'cohort')).sort(),publicationMonth:start.toISOString().slice(0,7),state:field(form,'revoke')==='on'?'revoked':'active',notBefore:start.toISOString(),expiresAt:end.toISOString()})
   const answer=await authorityRequest(`/api/governance/instruments/policy/${BRANCH_REPORTING_POLICY_KEY}/versions`,z.object({versionId:z.guid(),approvalRequestId:z.guid()}),signal,post({content,namedApproverIds:list(field(form,'approvers')),sourceInstrument:field(form,'source')}))
   setFeedback(t('Pending independent approval: ','En attente d’approbation indépendante : ')+answer.approvalRequestId)
  })}>
   <Field name="nationalOrg" label={t('Exact recipient national organization ID','Identifiant de l’organisation nationale destinataire')} required/>
   <Field name="recipient" label={t('Exact recipient principal ID','Identifiant exact du destinataire')} required/>
   <Area name="cohort" label={t('All 22 branch organization IDs, comma separated','Les 22 identifiants de section, séparés par des virgules')} required/>
   <Field name="approvers" label={t('At least 2 independent named approvers','Au moins 2 approbateurs indépendants nommés')} required/>
   <Field name="source" label={t('Publication decision reference','Référence de la décision de publication')} required/>
   <Check name="revoke" label={t('Propose revocation of this exact publication scope','Proposer la révocation de cette portée exacte')}/>
   <Action type="submit" disabled={busy}>{t('Propose publication policy','Proposer la politique de publication')}</Action>
  </Form>
  <a href="#authority-instruments-versions" className="underline">{t('Open policy history and adoption controls','Ouvrir l’historique et les contrôles d’adoption')}</a>
  <Form busy={busy} onSubmit={form=>void run(async signal=>{
   if(field(form,'understand')!=='on')throw new ScreenFailure(t('Confirm the one-release limit','Confirmez la limite d’une diffusion'))
   const answer=await authorityRequest('/api/governance/branch-reporting',z.object({publicationId:z.guid(),immutable:z.literal(true)}),signal,post({action:'publish'}))
   setFeedback(t('Immutable publication recorded: ','Publication immuable enregistrée : ')+answer.publicationId)
  })}>
   <Check name="understand" label={t('I understand this permanently spends this branch’s sole release after its exact policy has been adopted','Je comprends que cette action utilise définitivement la seule diffusion de cette section après adoption de sa politique exacte')}/>
   <Action type="submit" disabled={busy}>{t('Publish this branch snapshot','Publier l’instantané de cette section')}</Action>
  </Form>
  <Form busy={busy} onSubmit={form=>void run(async signal=>{
   const branchOrganizationIds=branchReportingCohortSchema.parse(list(field(form,'nationalCohort')).sort())
   setValue(await authorityRequest('/api/governance/branch-reporting',report,signal,post({action:'read_national',branchOrganizationIds})))
  })}>
   <Area name="nationalCohort" label={t('Exact 22-branch publication cohort','Cohorte exacte des 22 sections')} required/>
   <Action type="submit" disabled={busy}>{t('Read authorized national count bands','Lire les intervalles nationaux autorisés')}</Action>
  </Form>
  <div role="status" aria-live="polite">{feedback}</div>
  {value&&<div role="status"><p>{value.branchCount} {t('branches; publication month','sections; mois de publication')} {value.publicationMonth}</p><p>{t('Active primary intakes','Demandes initiales actives')}: {value.active.lower}–{value.active.upper}</p><p>{t('Resolved primary intakes','Demandes initiales résolues')}: {value.resolved.lower}–{value.resolved.upper}</p><p>{t(value.honesty,'Demandes initiales uniquement; une continuation officielle demeure une seule demande initiale. Instantanés immuables, sans dossiers, comparaisons de sections, classement ou probabilités individuelles. Une seule diffusion par section; les diffusions récurrentes exigent un nouvel examen de confidentialité.')}</p></div>}
 </section>
}
