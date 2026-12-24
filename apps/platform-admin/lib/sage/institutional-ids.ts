/**
 * Platform Admin — fictional identifier mapping for K1–K8 operator surfaces.
 *
 * Institutional contracts require SYN- identifiers. Session actor IDs and SAGE
 * workspace UUIDs are mapped server-side. Browser-supplied org/actor identity
 * is never trusted.
 */

export function fictionalInstitutionId(workspaceId: string): string {
  return `SYN-INST-${workspaceId.replace(/-/g, '').toUpperCase()}`
}

export function fictionalWorkspaceKey(workspaceId: string): string {
  return `SYN-WS-${workspaceId.replace(/-/g, '').toUpperCase()}`
}

export function fictionalPrincipalId(actorId: string): string {
  if (actorId.startsWith('SYN-')) return actorId
  const cleaned = actorId.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return `SYN-ACT-${cleaned || 'UNKNOWN'}`
}
