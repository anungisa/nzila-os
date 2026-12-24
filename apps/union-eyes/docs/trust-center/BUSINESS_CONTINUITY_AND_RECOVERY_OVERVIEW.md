# UnionEyes — Business Continuity and Recovery Overview

> **Audience:** Procurement reviewers, operations teams, institutional buyers.
> **Scope:** Public-safe summary of UnionEyes continuity, rollback, and recovery posture.
> **Caveats:** Claims use language such as "is designed to," "supports," and "provides evidence of."

---

## 1. Continuity Philosophy

UnionEyes is designed with institutional continuity as a first-class concern. Continuity
is addressed at three layers:

1. **Operational continuity** — documented runbooks, rehearsed deployment and rollback procedures.
2. **Governance continuity** — detection of steward turnover, authority gaps, and succession risks.
3. **Federation continuity** — continuity-sharing semantics across federation tiers.

---

## 2. Rollback Procedures

Rollback procedures have been documented and rehearsed for:

- Database migration rollback
- Application version rollback
- Configuration rollback

Rollback evidence is retained to support governance and procurement review.

*Supporting evidence:*
- `docs/operations/ROLLBACK_VALIDATION.md` — rollback procedure and validation evidence
- `docs/operations/PRODUCTION_CUTOVER_CHECKLIST.md` — production go-live checklist

---

## 3. Backup and Disaster Recovery

When last captured (May 2026), production database backups were kept for 30 days with point-in-time restore.

Restore status: provisioning was observed, recovery is not yet proven.

- The drill of 24 April 2026 failed, and no recovery time was measured.
- On 17 May and 20 May 2026, Azure point-in-time restore produced a healthy server from a production backup in about 4 and 6 minutes.
  The restored data was not read or reconciled. Those minutes are provisioning times, not recovery times.
- No restore with reconciled data, a measured recovery time and a measured recovery point is on file.

*Supporting evidence:*
- `docs/security/BACKUP_RESTORE_VALIDATION.md` — backup configuration and the provisioning drills
- `docs/operations/DEPLOYMENT_REHEARSAL.md` — deployment rehearsal results

---

## 4. Governance Continuity

UnionEyes includes a governance-level continuity model that detects and classifies:

- **Steward turnover:** When a steward leaves and their governance jurisdiction is not transferred.
- **Executive turnover:** When executive authority gaps emerge during leadership transitions.
- **Audit chain loss:** When continuity of the audit record is at risk.
- **Publication authority loss:** When no authorised publisher remains in a unit.
- **Governance orphaning:** When governance responsibilities become unowned.
- **Policy ownership gaps:** When no owner is assigned to a declared policy.

These are modeled in shadow mode and produce preparedness evidence without affecting operations.

*Supporting evidence:*
- `lib/governance-simulation/continuity.ts` — continuity stress simulation engine

---

## 5. Federation Continuity Sharing

At the federation level, UnionEyes supports continuity-sharing semantics:

- National observes continuity health trends across the federation.
- Locals retain sovereign control of their operational details.
- Continuity jurisdiction transfers are ledgered and replayable.

*Supporting evidence:*
- `lib/federation-sovereignty/coordination.ts` — continuity sharing model
- `lib/federation-sovereignty/ledger.ts` — sovereignty ledger

---

## 6. Continuity Posture Summary

| Dimension | Status |
|-----------|--------|
| Rollback procedures documented | ✅ Present |
| Rollback rehearsed with evidence | ✅ Present |
| Restore of a backup | Provisioning observed; data reconciliation and recovery time not measured |
| Governance continuity simulation | ✅ Present (shadow-mode) |
| Steward turnover detection | ✅ Present |
| Federation continuity sharing | ✅ Present |

---

*See also: [GOVERNANCE_AND_AUDITABILITY_OVERVIEW.md](./GOVERNANCE_AND_AUDITABILITY_OVERVIEW.md)*
