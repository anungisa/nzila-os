/** A disposable policy, independently reviewed and adopted through the actual
 * supported HTTP lifecycle. It is explicitly synthetic, never an institution's rule. */
import {expect} from '@playwright/test'
import {packetObject,packetPayload,type RuntimePacketJourney,type PreparedRuntimePacket} from './runtime-packet-journey'
import {runtimeRequestAs} from './runtime-auth'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
export async function prepareRuntimeReferralPolicy(j:RuntimePacketJourney,packet:PreparedRuntimePacket){
 const adopter=await runtimeRequestAs(U.adminPrimary.userId,j.organizationId),issuer=await j.api('issuer'),reviewer=await j.api('coordinator')
 const post=async(ctx:typeof issuer,url:string,data:unknown)=>packetObject(await packetPayload(await ctx.post(url,{data})))
 const key='synthetic-referral-'+j.runId,clockKey='synthetic_referral',calendarKey=key+'-calendar'
 let ruleId:string|undefined,calendarId:string|undefined
 const retire=async()=>{try{if(ruleId)await post(adopter,`/api/procedural-rules/rule-sets/${ruleId}/lifecycle`,{target:'retired',reason:'Disposable synthetic rehearsal completed; preserve all history'});if(calendarId)await post(adopter,`/api/procedural-rules/holiday-calendars/${calendarId}/lifecycle`,{target:'retired',reason:'Disposable synthetic rehearsal completed; preserve all history'})}finally{await adopter.dispose()}}
 try{
  const source=await post(issuer,'/api/procedural-rules/sources',{kind:'policy',title:'Synthetic referral qualification policy',edition:j.runId,language:'en',reference:'SYNTHETIC disposable source '+j.runId,effectiveFrom:'2099-01-01',effectiveTo:null,supersedesSourceId:null})
  const calendar=await post(issuer,'/api/procedural-rules/holiday-calendars',{calendarKey,origin:'human_authored',sourceReference:'SYNTHETIC disposable holiday '+j.runId,coverageFrom:'2099-01-01',coverageTo:'2099-12-31',days:['2099-01-05']})
  calendarId=String(calendar.id)
  for(const[target,actor]of [['reviewed',reviewer],['adopted',adopter]] as const)await post(actor,`/api/procedural-rules/holiday-calendars/${calendarId}/lifecycle`,{target,reason:'Independent synthetic qualification decision; no institutional adoption claimed'})
  const rule=await post(issuer,'/api/procedural-rules/rule-sets',{ruleKey:key,sourceId:source.id,origin:'human_authored',applicability:{regime:key,procedureRoute:key,employerIds:'*',bargainingGroups:'*',classifications:'*'},effectiveFrom:'2099-01-01',effectiveTo:null,definition:{stages:[{key:'final',level:1,label:'Synthetic final referral',waivable:false,isFinal:true}],transitions:[],clocks:[{key:clockKey,kind:'referral_limit',stageKey:'final',triggerEvent:'synthetic_referral_received',receiptMode:'occurrence',days:5,calendar:{mode:'business_days',weekendDays:[0,6],holidays:'excluded',rollForward:'next_working_day'},holidayCalendarKey:calendarKey,pausable:false,extension:{permitted:false,mutualAgreementRequired:false,parentParticipationRequired:false,maxTotalCalendarDays:null},sourceClause:'SYNTHETIC qualification clause1'}],requiredDeterminations:[],distinctDecisionMakerPerLevel:false}})
  ruleId=String(rule.id)
  for(const[target,actor]of [['reviewed',reviewer],['adopted',adopter]] as const)await post(actor,`/api/procedural-rules/rule-sets/${ruleId}/lifecycle`,{target,reason:'Independent synthetic qualification decision; no institutional adoption claimed'})
  const binding=await packetPayload(await issuer.put(`/api/grievances/${packet.caseId}/procedure`,{data:{regime:key,procedureRoute:key,employerRef:null,bargainingGroup:null,classification:null,matterCategory:null,referenceDay:'2099-01-02',determinations:{}}}))
  const fact=await post(issuer,`/api/grievances/${packet.caseId}/procedure/facts`,{kind:'trigger',payload:{event:'synthetic_referral_received',occurredAt:'2099-01-02T18:00:00Z',evidenceRef:'synthetic:'+j.runId}})
  const calculation=await post(issuer,`/api/grievances/${packet.caseId}/procedure/calculate`,{clockKey})
  expect(calculation.status,'a recorded exception is not a computed deadline').toBe('computed')
  const evidence=packetObject(calculation.evidence);expect(evidence.evidenceDigest).toMatch(/^[0-9a-f]{64}$/)
  expect(packetObject(evidence.ruleSet)).toMatchObject({id:ruleId,version:1,status:'adopted'});expect(packetObject(evidence.holidayCalendar)).toMatchObject({id:calendarId,calendarKey,version:1})
  const expected:unknown[]=[];let current=new Date('2099-01-02T12:00:00Z'),count=0
  while(count<5){current=new Date(current.getTime()+86400000);const day=current.toISOString().slice(0,10);if([0,6].includes(current.getUTCDay()))expected.push({day,action:'skipped',why:'weekend'});else if(day==='2099-01-05')expected.push({day,action:'skipped',why:'holiday'});else expected.push({day,action:'counted',count:++count})}
  expect(calculation.dueDay).toBe(current.toISOString().slice(0,10));expect(packetObject(evidence.trace).counting,'independent day-by-day expectation').toEqual(expected)
  const recipientReadback=packetObject(await j.get('recipient',`/api/grievances/${packet.caseId}/procedure`))
  expect(JSON.stringify(recipientReadback)).toContain(String(evidence.evidenceDigest))
  const assembled=await j.post('issuer',`/api/grievances/${packet.caseId}/handoff-packets`,{recipientUserId:j.people.recipient.userId,handoffRecordId:packet.handoffRecordId})
  const manifest=packetObject(assembled.manifest),fresh={...packet,packetId:String(assembled.packetId),packetSha256:String(manifest.packetSha256)}
  expect(fresh.packetSha256).toMatch(/^[0-9a-f]{64}$/)
  return{packet:fresh,source,calendar,rule,binding,fact,calculation,recipientReadback,manifest,retire}
 }catch(error){await retire().catch(()=>undefined);throw error}
}
