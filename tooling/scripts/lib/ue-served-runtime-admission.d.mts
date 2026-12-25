export interface RuntimeArtifact {
  readonly executionId: string
  readonly buildArtifactDigest: string
  readonly sourceSnapshotDigest: string
}
export interface MeasuredNextBuild {
  buildArtifactDigest: string
  inventoryDigest: string
  servingDigest: string
  buildId: string
}
export interface RetainedNextBuild extends MeasuredNextBuild {
  schema: string
  sourceSha: string
  executionId: string
  sourceSnapshotDigest: string
  sourcePlanDigest: string
  sourcePlanFileSha256: string
  boundarySourceDigest: string
  qualification: string
}
export interface PreparedServedBuild {
  readonly sourceSha: string
  readonly runtimeArtifact: RuntimeArtifact
  readonly buildId: string
}
export interface OwnedServedRuntimeAdmission {
  readonly runtimeArtifact: RuntimeArtifact
  readonly runtimeBinding: Record<string, unknown>
  readonly bindingFile: { readonly path: string; readonly sha256: string }
}
export const RETAINED_NEXT_BUILD_SCHEMA: string
export const OWNED_SERVED_RUNTIME_SCHEMA: string
export const RESTART_PREPARATION_FILES: readonly string[]
export function measureNextBuild(directory: string): MeasuredNextBuild
export function retainNextBuildArtifact(options: {
  buildDirectory: string; exportDirectory: string; sourceSha: string; executionId: string;
  sourceSnapshotDigest: string; sourcePlanDigest: string; sourcePlanFileSha256: string;
  boundarySourceDigest: string; buildArtifactDigest: string;
}): RetainedNextBuild
export function prepareQualifiedServedBuild(options: {
  stateDirectory: string; sourceSha: string; engineeringDirectory: string; operatorUrl: string;
}): Promise<PreparedServedBuild>
export function startPreparedServedNext(options: {
  prepared: PreparedServedBuild; origin: string; environment: NodeJS.ProcessEnv; logFile: string;
}): number | undefined
export function writeOwnedServedRuntimeAdmission(options: {
  prepared: PreparedServedBuild; pid: number; origin: string;
}): Promise<OwnedServedRuntimeAdmission>
export function readOwnedServedRuntimeAdmission(options: {
  stateDirectory: string; sourceSha: string; origin: string; operatorUrl?: string;
}): Promise<OwnedServedRuntimeAdmission>
export function assertOwnedServedRuntimeAdmission(handle: unknown): asserts handle is OwnedServedRuntimeAdmission
export function assertQualifiedServedEnvironment(options: {
  environment: NodeJS.ProcessEnv; stateDirectory: string; origin: string; operatorUrl: string;
}): void
export interface OwnedRestartLease { readonly beforeRuntimeBindingFile: { readonly path: string; readonly sha256: string }; readonly oldProcessExit: Readonly<Record<string, unknown>> }
export interface OwnedRestartProof { readonly restartProof: Readonly<Record<string, unknown>>; readonly restartProofFile: { readonly path: string; readonly sha256: string } }
export function stopOwnedServedRuntimeForRestart(options: { admission: OwnedServedRuntimeAdmission }): Promise<OwnedRestartLease>
export function finishOwnedServedRestart(options: { lease: OwnedRestartLease; admission: OwnedServedRuntimeAdmission }): Promise<OwnedRestartProof>
export function readOwnedServedRestart(options: { stateDirectory: string; sourceSha: string; origin: string; operatorUrl?: string }): Promise<OwnedRestartProof>
export function evaluateOwnedServedRestart(options: {
  receipt: Record<string, unknown>; beforeBinding: Record<string, unknown>; afterBinding: Record<string, unknown>;
  sourceSha: string; beforeSha256: string; afterSha256: string; preparationDigests: Record<string, string>;
}): { problems: string[]; independentlyVerifiedHostedProvenance: false }
export function evaluateOwnedServedRuntimeAdmission(options: {
  binding: Record<string, unknown>; engineeringReceipt: Record<string, unknown>; sourceSha: string;
  sourcePlanDigest: string; sourcePlanFileSha256: string; producerSha256: string;
  engineeringIndexSha256: string; retainedManifestSha256: string;
  nativeObservationBindings: { expectedImage: string; sourceAssetFileSha256: string; emitterSha256: string };
}): { problems: string[]; independentlyVerifiedHostedProvenance: false }

export function qualifiedMessageClassEnvironment(options: {
  enabled: boolean; environment: NodeJS.ProcessEnv; sourceSha?: string; now?: number;
}): Record<string, string>
