/** Exact reviewed117 predicate epoch; current installation never learns a target's body. */
import {createHash} from 'node:crypto'
export const HS_WORKFLOW_PREDICATE_EPOCH_SHA256='172a708e26c21b335710ad5cb7c15f83d4d1327af573a6562118ed9b9502449c'
/** Provenance only; never an alternative accepted current epoch. */
export const HS_WORKFLOW_HISTORICAL_SHARED_PROGRAMMES_SHA256='0f76c88b133331bbbfaa60c5d35312f7bbb222b1068cb349afcab924094d8ecf'
/** Reviewed additive EXECUTE for the three closed disposition/custody owners
 * on the existing transaction-id helper. H&S bodies/predicates are unchanged. */
export const HS_WORKFLOW_SHARED_PROGRAMMES_SHA256='69dd1f783f09f25ef7ed13d8824828d586b089473c9477dc2508ffb545367ecd'
export const HS_WORKFLOW_HISTORICAL_EFFECTIVE_PROGRAMME_SHA256='75b7942d2a22d07eb59fd9744b53b012f9e0f9b15fca6137822d11da82a572ef'
/** Differs from 2bbe855b… only in the organization predicate's embedded language and body digest (two places). */
export const HS_WORKFLOW_EFFECTIVE_PROGRAMME_SHA256='80f5dab87a6b7e90eb938f709ce8d62a2117cf6a2b212202b828fefde9fcc5e3'
export function assertHealthSafetyWorkflowSourceEpoch(sharedProgrammes:readonly string[],effectiveProgramme:string){
 const sha=(value:string)=>createHash('sha256').update(value).digest('hex')
 if(sharedProgrammes.length!==2||sha(JSON.stringify(sharedProgrammes))!==HS_WORKFLOW_SHARED_PROGRAMMES_SHA256||sha(effectiveProgramme)!==HS_WORKFLOW_EFFECTIVE_PROGRAMME_SHA256)throw Error('Exact reviewed117 predicate and effective H&S programme source epoch differs')
}
