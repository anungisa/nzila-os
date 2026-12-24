import { personaById, personaByOperatorId, type CivicPersona } from './personas'

export type CivicSession =
  | { status: 'missing-operator'; persona: null }
  | { status: 'unknown-operator'; persona: null }
  | { status: 'ready'; persona: CivicPersona }

export function resolveSession(operatorValue: string | undefined | null): CivicSession {
  if (!operatorValue || !operatorValue.trim()) {
    return { status: 'missing-operator', persona: null }
  }
  const value = operatorValue.trim()
  const persona = personaById(value) ?? personaByOperatorId(value)
  if (!persona) return { status: 'unknown-operator', persona: null }
  return { status: 'ready', persona }
}
