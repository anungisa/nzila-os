import type {ServedPhase} from '../../../apps/union-eyes/e2e/helpers/served-phase-admission.mjs'
export const SUPPLEMENT_PHASE:'frozen-demo-rehearsal'
export const SUPPLEMENT_MANIFEST:string
export const MATRIX_PHASES:readonly string[]
export const FROZEN_SCRIPT_SHA256:string
export const MATRIX_FIELDS:readonly string[]
export const VIEWPORTS:Readonly<Record<'desktop'|'mobile',{width:number;height:number}>>
export interface ReviewedEvidenceRecipient {publicKeyPem:string;keyId:string;spkiSha256:string;modulusLength:number;recordSha256:string;provenanceSha256:string;authority:'REVIEWED_SOURCE_ADOPTION_ONLY';independentDecryptReadback:'UNVERIFIED'}
export interface TrustedDemoRuntime {schema:'UE_UX05_TRUSTED_RUNTIME/1';candidateSha:string;databaseFingerprint:string;runtimeBindingSha256:string;artifactIdentitySha256:string;phaseExecutionRunId:string;phaseId:string}
export interface DemoEvidenceCustody {schema:'UE_UX05_ENCRYPTED_PHASE/1';context:TrustedDemoRuntime;status:'CAPTURED_EXECUTED_SOURCE_RECEIPTS'|'CAPTURED_FAILED_OR_PARTIAL';privateJoinSha256:string;recipient:Record<string,string>;files:Array<Record<string,unknown>>;failureCodes:string[];[field:string]:unknown}
export function phaseRequiresDemoEvidence(phaseId:string):boolean
export function validateSupplementManifest(manifest:unknown):ServedPhase
export function readReviewedEvidenceRecipient(root:string,candidateSha:string):ReviewedEvidenceRecipient
export function sealFrozenDemoPhase(input:{state:string;recipient:ReviewedEvidenceRecipient;context:TrustedDemoRuntime;privateRun:string;phase:ServedPhase;report:unknown;driver:unknown;runtimeRevalidated:boolean;sourceStable:boolean}):DemoEvidenceCustody
export function finalizeFrozenDemoProgramme(input:{root:string;state:string;candidateSha:string;databaseFingerprint:string;artifactIdentitySha256:string;runtimeBindingSha256:string}):Promise<Record<string,unknown>>
