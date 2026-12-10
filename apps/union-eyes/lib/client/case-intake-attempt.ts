import { z } from 'zod'

export type IntakeActor = { organizationId: string; userId: string }
type AttemptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const savedAttempt = z.strictObject({
  key: z.guid(),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
})

export class IntakeRecoveryUnavailable extends Error {}
export class IntakeRecoveryPayloadChanged extends Error {}

const slot = ({ organizationId, userId }: IntakeActor) =>
  `ue.intake.pending.v1:${JSON.stringify([organizationId, userId])}`

function getAttempt(storage: AttemptStorage, actor: IntakeActor) {
  try {
    const raw = storage.getItem(slot(actor))
    return raw === null ? null : savedAttempt.parse(JSON.parse(raw))
  } catch {
    throw new IntakeRecoveryUnavailable('INTAKE_RECOVERY_READ_FAILED')
  }
}

/** Save only retry identity and a salted fingerprint, never fields, attachments or the request body. */
export async function retainIntakeAttempt(storage: AttemptStorage, actor: IntakeActor, body: string, assertCurrent: () => void) {
  const existing = getAttempt(storage, actor)
  let key: string
  let fingerprint: string
  try {
    key = existing?.key ?? crypto.randomUUID()
    const bytes = new TextEncoder().encode(`ue.intake.browser.v1|${key}|${body}`)
    fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      .map((byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    throw new IntakeRecoveryUnavailable('INTAKE_RECOVERY_FINGERPRINT_FAILED')
  }
  assertCurrent()
  if (getAttempt(storage, actor)?.key !== existing?.key) {
    throw new IntakeRecoveryUnavailable('INTAKE_RECOVERY_CHANGED_DURING_PREPARATION')
  }
  if (existing && existing.fingerprint !== fingerprint) throw new IntakeRecoveryPayloadChanged('INTAKE_RECOVERY_PAYLOAD_CHANGED')
  try {
    if (!existing) storage.setItem(slot(actor), JSON.stringify({ key, fingerprint }))
  } catch {
    throw new IntakeRecoveryUnavailable('INTAKE_RECOVERY_WRITE_FAILED')
  }
  return { key, retry: existing !== null }
}

export function releaseIntakeAttempt(storage: AttemptStorage, actor: IntakeActor, key?: string) {
  const current = getAttempt(storage, actor)
  if (!current || (key && current.key !== key)) return
  try {
    storage.removeItem(slot(actor))
  } catch {
    throw new IntakeRecoveryUnavailable('INTAKE_RECOVERY_REMOVE_FAILED')
  }
}
