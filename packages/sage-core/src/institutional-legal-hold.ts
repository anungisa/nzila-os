// ─── @nzila/sage-core — legal hold interaction for institutional records ────
// Holds block destruction and silent rewrite of institutional authority,
// source, interpretive, decision, accountability, and CLEAR records.
// Append-only revocation/custody remains allowed so history is preserved.

import { conflict, invalidInput, notFound } from './service-errors'
import {
  cloneJson,
  parseUtcTimestamp,
  requireFictionalId,
  requireText,
  type SageInstitutionalRecordKind,
} from './institutional-common'

export type SageInstitutionalLegalHold = {
  id: string
  institutionId: string
  recordKind: SageInstitutionalRecordKind
  recordId: string
  status: 'active' | 'released'
  reason: string
  placedBy: string
  placedAt: string
  releasedBy?: string | null
  releasedAt?: string | null
  fictional: true
  fictionalLabel: 'FICTIONAL'
}

export class SageInstitutionalLegalHoldRegistry {
  private readonly holds = new Map<string, SageInstitutionalLegalHold>()

  place(input: {
    id: string
    institutionId: string
    recordKind: SageInstitutionalRecordKind
    recordId: string
    reason: string
    placedBy: string
    placedAt: string
  }): SageInstitutionalLegalHold {
    const hold: SageInstitutionalLegalHold = {
      id: requireFictionalId(input.id, 'hold.id'),
      institutionId: requireFictionalId(input.institutionId, 'institutionId'),
      recordKind: input.recordKind,
      recordId: requireFictionalId(input.recordId, 'recordId'),
      status: 'active',
      reason: requireText(input.reason, 'reason'),
      placedBy: requireFictionalId(input.placedBy, 'placedBy'),
      placedAt: input.placedAt,
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    }
    parseUtcTimestamp(hold.placedAt, 'placedAt')
    if (this.holds.has(hold.id)) invalidInput('Legal hold identifier already exists')
    this.holds.set(hold.id, hold)
    return cloneJson(hold)
  }

  release(input: {
    holdId: string
    releasedBy: string
    releasedAt: string
  }): SageInstitutionalLegalHold {
    const hold = this.holds.get(requireFictionalId(input.holdId, 'holdId'))
    if (!hold) notFound('Legal hold')
    if (hold.status !== 'active') conflict('Legal hold is not active')
    parseUtcTimestamp(input.releasedAt, 'releasedAt')
    hold.status = 'released'
    hold.releasedBy = requireFictionalId(input.releasedBy, 'releasedBy')
    hold.releasedAt = input.releasedAt
    return cloneJson(hold)
  }

  isHeld(institutionId: string, recordKind: SageInstitutionalRecordKind, recordId: string): boolean {
    for (const hold of this.holds.values()) {
      if (
        hold.status === 'active' &&
        hold.institutionId === institutionId &&
        hold.recordKind === recordKind &&
        hold.recordId === recordId
      ) {
        return true
      }
    }
    return false
  }

  assertDestroyAllowed(
    institutionId: string,
    recordKind: SageInstitutionalRecordKind,
    recordId: string,
  ): void {
    if (this.isHeld(institutionId, recordKind, recordId)) {
      conflict('Active legal hold blocks destruction of this institutional record')
    }
  }

  assertRewriteAllowed(
    institutionId: string,
    recordKind: SageInstitutionalRecordKind,
    recordId: string,
  ): void {
    if (this.isHeld(institutionId, recordKind, recordId)) {
      conflict('Active legal hold blocks silent rewrite of this institutional record')
    }
  }

  listActive(institutionId: string): SageInstitutionalLegalHold[] {
    return [...this.holds.values()]
      .filter((h) => h.institutionId === institutionId && h.status === 'active')
      .map(cloneJson)
  }

  snapshot(): SageInstitutionalLegalHold[] {
    return [...this.holds.values()].map(cloneJson)
  }

  restore(holds: readonly SageInstitutionalLegalHold[]): void {
    this.holds.clear()
    for (const hold of holds) this.holds.set(hold.id, cloneJson(hold))
  }
}
