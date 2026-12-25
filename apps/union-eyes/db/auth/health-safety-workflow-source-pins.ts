/** Exact reviewed117 predicate epoch; current installation never learns a target's body. */
import {createHash} from 'node:crypto'
export const HS_WORKFLOW_PREDICATE_EPOCH_SHA256='172a708e26c21b335710ad5cb7c15f83d4d1327af573a6562118ed9b9502449c'
/** Provenance only; never an alternative accepted current epoch. */
export const HS_WORKFLOW_HISTORICAL_SHARED_PROGRAMMES_SHA256='0f76c88b133331bbbfaa60c5d35312f7bbb222b1068cb349afcab924094d8ecf'
/** Reviewed additive EXECUTE for the three closed disposition/custody owners
 * on the existing transaction-id helper. H&S bodies/predicates are unchanged.
 * Differs from 69dd1f78… only in the formal-person read decision, which asks for case:read and case:read_internal
 * in one pass over the same sources, locks and standing (db/auth/formal-person-read-authority.ts). */
export const HS_WORKFLOW_SHARED_PROGRAMMES_SHA256='6280051ecca9a420daa31e198e2db07820ca43b861fbb65a8505b50c491dd01e'
export const HS_WORKFLOW_HISTORICAL_EFFECTIVE_PROGRAMME_SHA256='75b7942d2a22d07eb59fd9744b53b012f9e0f9b15fca6137822d11da82a572ef'
/** Differs from 80f5dab8… only in the organization predicate's embedded body digest (two places). */
export const HS_WORKFLOW_EFFECTIVE_PROGRAMME_SHA256='d6542cf9bc9a9394657eec4d60ef67d09afc53b4497ff80f38f3a08df16a2a6d'
export function assertHealthSafetyWorkflowSourceEpoch(sharedProgrammes:readonly string[],effectiveProgramme:string){
 const sha=(value:string)=>createHash('sha256').update(value).digest('hex')
 if(sharedProgrammes.length!==2||sha(JSON.stringify(sharedProgrammes))!==HS_WORKFLOW_SHARED_PROGRAMMES_SHA256||sha(effectiveProgramme)!==HS_WORKFLOW_EFFECTIVE_PROGRAMME_SHA256)throw Error('Exact reviewed117 predicate and effective H&S programme source epoch differs')
}
