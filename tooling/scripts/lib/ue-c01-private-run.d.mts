export const C01_ROOT:string
export const C01_REPORTER:string
export const C01_TITLE:string
export const C01_SOURCE_PATHS:string[]
export interface PrivateC01Run {schema:'UE_QUALIFIED_PRIVATE_RUN/1';runId:string;candidate:string;state:string;directory:string;phaseId:string;mode:'EXECUTE'|'COLLECT';args:string[];nonceSha256:string;launcherPid:number;sourcePins:Record<string,string>}
export function requirePrivateC01Environment(env:NodeJS.ProcessEnv):void
export function readPrivateC01Run(env?:NodeJS.ProcessEnv):PrivateC01Run
export function readPrivateQualifiedRun(env?:NodeJS.ProcessEnv):PrivateC01Run
export function requirePrivateC01Reporter(config:unknown,env?:NodeJS.ProcessEnv):PrivateC01Run
export function requireQualifiedPhaseConfig(config:string,env?:NodeJS.ProcessEnv,argv?:string[]):{reporter:[[string]];outputDir:string;use:{trace:'off';screenshot:'off';video:'off'}}
export function runPrivateQualifiedPhase(options:{state:string;candidate:string;phaseId:string;mode?:'EXECUTE'|'COLLECT';environment?:NodeJS.ProcessEnv;timeoutMs?:number}):Promise<{valid:boolean;result:{code:number|null;signal:string|null;reaped:boolean};report:Record<string,unknown>|null;reportSha256:string|null;directory:string;runId:string}>
export function hash(value:string|Buffer):string
export function privateRunBytes(file:string,maximum?:number):Buffer
export function writePrivateRunFile(file:string,bytes:string|Buffer):void

export function requirePrivateQualifiedTest(info:import('@playwright/test').TestInfo,env?:NodeJS.ProcessEnv):PrivateC01Run
export function requirePrivateQualifiedHook(info:import('@playwright/test').TestInfo,env?:NodeJS.ProcessEnv):PrivateC01Run

export function assertPrivateQualifiedCleanup(state:string):void
