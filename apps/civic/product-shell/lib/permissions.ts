import { SAGE_RESTRICTED_SENSITIVITIES, type SageSourceAttestation } from '@nzila/sage-core'
import { requireClassification } from './classification'
import { CIVIC_SHELL_INSTITUTION_ID, CIVIC_SHELL_NOW, CIVIC_SHELL_RESOURCE_ID } from './constants'
import type { CivicPersona } from './personas'
import { actorFor, getCivicSageRuntime, mandatesFor } from './sage-runtime'
import type { CivicSession } from './session'

export type PermissionDenial = {
  allowed: false
  code:
    | 'missing-operator'
    | 'unknown-operator'
    | 'missing-mandate'
    | 'missing-classification'
    | 'restricted-evidence'
    | 'non-human'
    | 'admin-cannot-ratify'
    | 'sage-denied'
  message: string
}

export type PermissionGrant = { allowed: true }

export type PermissionResult = PermissionGrant | PermissionDenial

export function requireReadySession(session: CivicSession): PermissionResult {
  if (session.status === 'missing-operator') {
    return { allowed: false, code: 'missing-operator', message: 'No fictional operator is selected.' }
  }
  if (session.status === 'unknown-operator') {
    return { allowed: false, code: 'unknown-operator', message: 'Unknown fictional operator.' }
  }
  return { allowed: true }
}

export function requireMandate(persona: CivicPersona): PermissionResult {
  const mandates = mandatesFor(persona).filter(
    (mandate) => !mandate.revokedAt && mandate.expiresAt > CIVIC_SHELL_NOW,
  )
  if (!persona.mandateId || mandates.length === 0) {
    return {
      allowed: false,
      code: 'missing-mandate',
      message: 'No effective attested mandate is bound to this operator.',
    }
  }
  return { allowed: true }
}

export function evaluateConsequentialAction(
  persona: CivicPersona,
  action: string,
): PermissionResult {
  if (persona.actorKind !== 'human') {
    return {
      allowed: false,
      code: 'non-human',
      message: 'System, AI, and facilitator actors cannot perform consequential institutional actions.',
    }
  }
  if (
    persona.applicationRoles.some((role) =>
      ['platform_admin', 'organization_admin', 'tenant_admin'].includes(role),
    ) &&
    (action === 'ratify' || action === 'adopt' || action === 'approve')
  ) {
    const mandate = requireMandate(persona)
    if (!mandate.allowed) {
      return {
        allowed: false,
        code: 'admin-cannot-ratify',
        message: 'Tenant administrator cannot ratify without a mandate.',
      }
    }
  }
  try {
    getCivicSageRuntime().authority.assertConsequentialAction(actorFor(persona), {
      institutionId: CIVIC_SHELL_INSTITUTION_ID,
      principalId: persona.operatorId,
      action,
      resourceId: CIVIC_SHELL_RESOURCE_ID,
      commitAt: CIVIC_SHELL_NOW,
    })
    return { allowed: true }
  } catch (error) {
    return {
      allowed: false,
      code: 'sage-denied',
      message: error instanceof Error ? error.message : 'SAGE refused the action.',
    }
  }
}

export function visibleSources(
  persona: CivicPersona,
  sources: readonly SageSourceAttestation[],
): { visible: SageSourceAttestation[]; withheld: SageSourceAttestation[]; unclassified: number } {
  const visible: SageSourceAttestation[] = []
  const withheld: SageSourceAttestation[] = []
  let unclassified = 0
  const leastPrivilege = persona.id === 'PERSONA-12' || persona.id === 'PERSONA-14'
  for (const source of sources) {
    const classification = requireClassification(source.sensitivity)
    if (!classification.ok) {
      unclassified += 1
      continue
    }
    if (
      leastPrivilege &&
      (classification.restricted ||
        (SAGE_RESTRICTED_SENSITIVITIES as readonly string[]).includes(source.sensitivity) ||
        source.availabilityStatus === 'quarantined')
    ) {
      withheld.push(source)
      continue
    }
    visible.push(source)
  }
  return { visible, withheld, unclassified }
}

export function refuseUnclassified(sensitivity: string | null | undefined): PermissionResult {
  const classification = requireClassification(sensitivity)
  if (!classification.ok) {
    return {
      allowed: false,
      code: 'missing-classification',
      message: 'Evidence without a classification is refused.',
    }
  }
  return { allowed: true }
}

export function canSeeRestricted(persona: CivicPersona): boolean {
  return persona.id === 'PERSONA-06' || persona.id === 'PERSONA-07' || persona.id === 'PERSONA-01'
}
