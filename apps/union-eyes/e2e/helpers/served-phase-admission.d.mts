export interface ServedPhase {
  config:string
  files:string[]
  projects:string[]
  expectedInstances:number
  repeatEach:1
  zeroSkipped:true
  runtimeProfile:'default-off'|'proof-recovery-enabled'
  orchestration?:'restart'
  restartStage?:'prepare-filing'|'prepare-mandates'|'verify-persistence'
  requiresRestart?:true
  grep?:string
  env?:Record<string,string>
  assertions:Array<{project:string;file:string;titlePath:string[]}>
}
export function servedPhaseSelection(phase:ServedPhase):string[]
export function evaluateServedPhaseAdmission(input:{
  receipt:unknown
  sourceSha:string
  manifestText:string
  manifestSha256:string
  phaseId:string
  resultsSha256:string
  report:unknown
}):{problems:string[];phase:ServedPhase|null}
