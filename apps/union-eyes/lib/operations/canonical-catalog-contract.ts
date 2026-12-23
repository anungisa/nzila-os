/** Pure packaged contract projection. Runtime inspection stays in canonical-catalog-admission. */
import baseContract from './catalog-authority-contract.json'
import v2Decisions from './catalog-v2-decisions.json'
import { catalogContractDigest, type ContainedParentPolicy } from './catalog-admission-core.mjs'
import type { PhysicalTriggerDescriptor } from '@/db/auth/physical-guard-catalog'
import type { FunctionExecutionAttributes } from '../../../../tooling/scripts/lib/union-eyes-function-execution-attributes'
import type { CompleteCompanionSourceContext } from '../../../../tooling/scripts/lib/union-eyes-companion-source-context'
import type { CurrentFunctionDescriptor, CurrentPolicyDescriptor } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'

export type CurrentOverlay = {
  entries: { table: string; classification: string; runtime: string[]; system: string[]; decision: string }[]
  currentSecurity?: {
    sourcePlanDigest?: string
    currentFunctions: CurrentFunctionDescriptor[]
    currentFunctionExecutionAttributes?: FunctionExecutionAttributes[]
    policies?: readonly CurrentPolicyDescriptor[]
    policyTables?: string[]
    completeCompanionSource?: CompleteCompanionSourceContext
    approvedColumnGrants: { schema: string; table: string; role: string; privilege: string; columns: string[]; grantable: boolean }[]
    dedicatedRolePrivileges: { schema: string; table: string; role: string; privileges: string[] }[]
    nonPublic: { schema: string; table: string; runtime: string[]; system: string[] }[]
    approvedViews?: { schema: string; table: string; runtime: string[]; system: string[] }[]
    runtimeSchemaUsage: string[]; systemSchemaUsage: string[]
    requiredSessionPolicy: { name: string; command: string; permissive: boolean; roles: string[]; predicate: string }
    requiredContainedParentPolicies: ContainedParentPolicy[]
    requiredPhysicalTriggers: PhysicalTriggerDescriptor[]
  }
}
const currentOverlay = v2Decisions as unknown as CurrentOverlay

/** The canonical source projection replaces current permissions, never history.
 * A corrupt base or an ungenerated current overlay remains a denial. */
export function canonicalCatalogContract(base = baseContract) {
  return canonicalCatalogContractFromOverlay(base, currentOverlay)
}

/** Installer callers provide the freshly compiled source projection; application
 * reads use only the packaged projection above. An invalid historical digest
 * stays invalid in either path. */
export function canonicalCatalogContractFromOverlay(base: typeof baseContract, overlay: CurrentOverlay) {
  if (catalogContractDigest(base.payload) !== base.digest) return base
  const historical = structuredClone(base.payload), current = overlay.currentSecurity
  if (!current) {
    const payload = { ...historical, currentFunctions: undefined }
    return { payload, digest: catalogContractDigest(payload) }
  }
  const payload = {
    ...historical,
    entries: overlay.entries.map(({ decision: _decision, ...entry }) => entry),
    nonPublic: current.nonPublic,
    approvedViews: current.approvedViews ?? [],
    runtimeSchemaUsage: current.runtimeSchemaUsage,
    systemSchemaUsage: current.systemSchemaUsage,
    approvedColumnGrants: current.approvedColumnGrants,
    dedicatedRolePrivileges: current.dedicatedRolePrivileges,
    currentFunctions: current.currentFunctions,
    currentFunctionExecutionAttributes: current.currentFunctionExecutionAttributes,
    currentPolicies: current.policies,
    currentPolicyTables: current.policyTables,
    completeCompanionSource: current.completeCompanionSource,
    requiredSessionPolicy: current.requiredSessionPolicy,
    requiredContainedParentPolicies: current.requiredContainedParentPolicies,
    requiredPhysicalTriggers: current.requiredPhysicalTriggers,
  }
  return { payload, digest: catalogContractDigest(payload) }
}

