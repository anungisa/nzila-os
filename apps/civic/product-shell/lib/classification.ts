import { SAGE_RESTRICTED_SENSITIVITIES } from '@nzila/sage-core'

export type ClassificationResult =
  | { ok: true; sensitivity: string; restricted: boolean }
  | { ok: false; reason: 'missing-classification' }

export function requireClassification(sensitivity: string | null | undefined): ClassificationResult {
  if (typeof sensitivity !== 'string' || !sensitivity.trim()) {
    return { ok: false, reason: 'missing-classification' }
  }
  const value = sensitivity.trim()
  return {
    ok: true,
    sensitivity: value,
    restricted: (SAGE_RESTRICTED_SENSITIVITIES as readonly string[]).includes(value),
  }
}

export const UNCLASSIFIED_INTAKE = {
  intakeId: 'SYN-INTAKE-P01-UNCLASS',
  title: 'FICTIONAL unclassified intake — classification missing',
  sensitivity: '',
  fictional: true as const,
}
