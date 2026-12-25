export const ENTERPRISE_QUALIFICATION_PROFILES: readonly { readonly id: string; readonly concurrency: number; readonly rampSeconds: number; readonly steadySeconds: number; readonly instances: number; readonly clientAddresses: number }[]
export const DEPLOYED_DATABASE: { readonly cpus: number; readonly maxConnections: number }
export const ENTERPRISE_QUALIFICATION_SCHEMA: string
export function enterpriseQualificationAdmission(env: NodeJS.ProcessEnv, platform: string, candidate: string, clean: boolean): string
export function verifyEnterpriseProfileReceipt(receipt: unknown, expected: { candidate: string; profile: string }): { profile: string; engineeringTargetsMet: true; acceptanceClaim: false }
