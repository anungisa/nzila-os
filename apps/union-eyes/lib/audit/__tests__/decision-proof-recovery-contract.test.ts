import { expect, it } from 'vitest'
import { classifyProofFailure, proofRecoveryPolicySchema, proofRecoveryRequestBody } from '../decision-proof-recovery-contract'
const org='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222'
const policy=()=>({schema:'ue.proof-recovery-policy.v1',organizationId:org,allowedFailureClasses:['transient_provider','signing_key_unavailable','transient_ledger','unknown_exhausted'],maxRecoveryGenerations:3,maxAttemptsPerRecovery:12,authorizationMinutes:1440,approverIds:['independent-a','independent-b']})
const body=()=>({operationId:id,envelopeDigest:'a'.repeat(64),baseGeneration:0,expectedFailureCode:'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED',policyVersionId:org,purpose:'provider_restored',evidenceReference:'review:synthetic/123'})
it.each([
 ['PROVIDER_OBJECT_UNAVAILABLE','transient_provider','provider_restored'],
 ['PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED','transient_provider','provider_restored'],
 ['LEDGER_SIGNING_KEY_UNAVAILABLE','signing_key_unavailable','signing_material_restored'],
 ['HISTORICAL_SIGNING_KEY_UNAVAILABLE_RETRY_EXHAUSTED','signing_key_unavailable','signing_material_restored'],
 ['LEDGER_READ_UNAVAILABLE_RETRY_EXHAUSTED','transient_ledger','ledger_restored'],
])('only typed availability failure %s permits the corresponding bounded resettlement purpose', (code,classification,requiredPurpose)=>{
 expect(classifyProofFailure(code)).toEqual({classification,eligible:true,mode:'resettle',requiredPurpose})
})
it.each(['PROOF_RETRY_EXHAUSTED','PROOF_PENDING_RETRY_EXHAUSTED','LEASE_RETRY_EXHAUSTED'])('%s cannot authorize a fresh signature or provider write',code=>{
 const result=classifyProofFailure(code);expect(result).toEqual({classification:'unknown_exhausted',eligible:true,mode:'verify_existing',requiredPurpose:'existing_receipt_reconciliation'});expect(result.requiredPurpose).not.toBe('provider_restored')
})
it.each([
 ['UE_DECISION_PROOF_SIGNING_LEASE_REQUIRED','authentication_authority_failure'],
 ['UE_DECISION_PROOF_SIGNING_BINDING_INVALID','authentication_authority_failure'],
 ['RECOVERY_AUTHORITY_REVOKED','authentication_authority_failure'],
 ['ENVELOPE_DIGEST_MISMATCH','immutable_envelope_conflict'],
 ['OBLIGATION_BINDING_INVALID','immutable_envelope_conflict'],
 ['LEDGER_RECORD_CONFLICT','immutable_envelope_conflict'],
 ['NAR_CHAIN_RECONCILIATION_REQUIRED','immutable_envelope_conflict'],
 ['PROOF_SETTLEMENT_RECEIPT_INVALID','immutable_envelope_conflict'],
 ['PROVIDER_OBJECT_CONTENT_MISMATCH','provider_object_mismatch'],
 ['PROVIDER_OBJECT_MISSING','provider_object_mismatch'],
 ['NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED','provider_object_mismatch'],
 ['NAR_IMMUTABLE_STORAGE_OBJECT_IDENTITY_UNVERIFIED','provider_object_mismatch'],
 ['UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD','historical_authenticity_failure'],
 ['LEGACY_OBLIGATION_WITHOUT_ENVELOPE','historical_authenticity_failure'],
 ['HISTORICAL_AUTHENTICITY_FAILED','historical_authenticity_failure'],
 ['POLICY_PROHIBITED','permanent_or_prohibited'],
 ['UNCLASSIFIED_FAILURE','permanent_or_prohibited'],
])('permanent/security failure %s cannot become recovery authority',(code,classification)=>{
 expect(classifyProofFailure(code)).toEqual({classification,eligible:false,mode:null,requiredPurpose:null})
 expect(classifyProofFailure(`${code}_RETRY_EXHAUSTED`).eligible).toBe(false)
})
it.each([null,'','provider unavailable','PROVIDER_OBJECT_UNAVAILABLE\n','?sig=secret','a'.repeat(97),'UNTRUSTED_PROVIDER_OBJECT_UNAVAILABLE','PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED_RETRY_EXHAUSTED'])('malformed or lookalike failure %j fails closed',code=>{const result=classifyProofFailure(code);expect(result.eligible).toBe(false);expect(result.mode).toBeNull();expect(result.requiredPurpose).toBeNull()})
it('accepts the finite policy/request boundary without treating document contents as authority',()=>{expect(proofRecoveryPolicySchema.safeParse(policy()).success).toBe(true);expect(proofRecoveryRequestBody.safeParse(body()).success).toBe(true)})
it.each([
 ['maxRecoveryGenerations',0],['maxRecoveryGenerations',4],['maxRecoveryGenerations',1.5],
 ['maxAttemptsPerRecovery',0],['maxAttemptsPerRecovery',13],['maxAttemptsPerRecovery',Infinity],
 ['authorizationMinutes',0],['authorizationMinutes',1441],['organizationId','foreign-label'],
 ['allowedFailureClasses',[]],['allowedFailureClasses',['transient_provider','transient_provider']],
 ['allowedFailureClasses',['provider_object_mismatch']],['approverIds',['one']],['approverIds',['same','same']],
 ['approverIds',['reviewer-a','reviewer b']],['approverIds',Array.from({length:11},(_,i)=>`reviewer-${i}`)],
])('policy refuses unbounded, duplicate or malformed %s=%j',(key,value)=>{expect(proofRecoveryPolicySchema.safeParse({...policy(),[key]:value}).success).toBe(false)})
it.each(['actorId','allowAdminRecovery','overrideEnvelope','providerCredentials','skipProviderVerification'])('closed policy refuses authority expansion %s',key=>{expect(proofRecoveryPolicySchema.safeParse({...policy(),[key]:true}).success).toBe(false)})
it.each([
 ['operationId','request-alias'],['envelopeDigest','b'.repeat(63)],['envelopeDigest','A'.repeat(64)],
 ['baseGeneration',-1],['baseGeneration',4],['baseGeneration',0.1],['policyVersionId','latest'],
 ['expectedFailureCode','provider unavailable'],['purpose','force_retry'],
 ['evidenceReference','https://blob.example.test/object?sig=secret'],['evidenceReference','Bearer secret'],
 ['evidenceReference','https://user:password@provider.example/object'],['evidenceReference','private\nprotected payload'],
 ['evidenceReference','x'.repeat(501)],
])('request refuses malformed/credential-bearing %s=%j',(key,value)=>{expect(proofRecoveryRequestBody.safeParse({...body(),[key]:value}).success).toBe(false)})
it.each(['actorId','organizationId','recoveryMode','attemptBudget','status','envelope','leaseId','skipAuthority'])('request refuses caller override %s',key=>{expect(proofRecoveryRequestBody.safeParse({...body(),[key]:'override'}).success).toBe(false)})
it('organization, mode and purpose remain service-bound rather than inferred from a syntactically valid document',()=>{
 const foreign='33333333-3333-4333-8333-333333333333'
 expect(proofRecoveryPolicySchema.parse({...policy(),organizationId:foreign}).organizationId).toBe(foreign)
 const unknown=classifyProofFailure('LEASE_RETRY_EXHAUSTED')
 expect(unknown.mode).toBe('verify_existing');expect(unknown.requiredPurpose).not.toBe(body().purpose)
 // Schema validation never purports to compare this policy to a transaction's canonical tenant,
 // authorize this actor, or admit a mismatched purpose: the real recovery service and DB must refuse.
 expect(proofRecoveryRequestBody.parse({...body(),expectedFailureCode:'LEASE_RETRY_EXHAUSTED'}).purpose).toBe('provider_restored')
})
