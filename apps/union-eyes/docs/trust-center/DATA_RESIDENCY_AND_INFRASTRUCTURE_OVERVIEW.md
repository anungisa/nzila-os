# UnionEyes — Data Residency and Infrastructure Overview

> **Audience:** Procurement reviewers, privacy officers, institutional buyers.
> **Scope:** Public-safe summary of UnionEyes infrastructure topology and data residency posture.
> **Caveats:** Claims use language such as "is designed to," "supports," and "provides evidence of."
> Specific infrastructure provider details are available under NDA to qualified buyers.

---

## 1. Infrastructure Architecture

UnionEyes is a Next.js application built on a PostgreSQL-backed data layer, deployed within
a managed cloud infrastructure. The platform is designed for single-tenant or controlled
multi-tenant deployments in pilot mode.

**Key infrastructure characteristics:**

- **Database:** PostgreSQL with Drizzle ORM. Schema changes are managed through versioned
  migrations.
- **Authentication:** Server-side session management. No client-side credential storage.
- **File storage:** Object storage (provider configurable) for document attachments. No
  uncontrolled public access to stored files.
- **Email/notifications:** Managed through configurable provider integrations.
- **Background processing:** Queue-based job processing for long-running operations.

*Supporting evidence:*
- `docs/operations/PRODUCTION_TOPOLOGY.md` — infrastructure topology documentation
- `docs/operations/PHASE_A_PRODUCTION_INFRA_VALIDATION.md` — infrastructure validation evidence

---

## 2. Data Residency

UnionEyes is designed to support data residency configurations appropriate for Canadian
labour organisations.

- Database deployment is configurable to Canadian cloud regions.
- Records are stored in the configured region. AI features are the exception: they process prompts in the United States.
- Data residency requirements specific to a buyer's jurisdiction should be discussed
  during procurement.

---

## 3. Database Integrity

- Schema changes are versioned SQL files in the repository. A SHA-256 manifest of 9 September 2026 lists 97 of them; later files are
  not in it.
- Migration timestamps and ordering are validated to prevent future-dated or duplicate migrations.
- The migration history is auditable by independent reviewers.

*Supporting evidence:*
- `apps/union-eyes/db/migrations/MANIFEST.md` — SHA-256 migration manifest of 9 September 2026
- `apps/union-eyes/db/migrations/`, `apps/union-eyes/db/migrations-platform/` — versioned migration SQL files

---

## 4. Backup and Recovery

When last captured (May 2026), production database backups were kept for 30 days with point-in-time restore.

Restore status: provisioning was observed, recovery is not yet proven.

- The drill of 24 April 2026 failed, and no recovery time was measured.
- On 17 May and 20 May 2026, Azure point-in-time restore produced a healthy server from a production backup in about 4 and 6 minutes.
  The restored data was not read or reconciled. Those minutes are provisioning times, not recovery times.
- No restore with reconciled data, a measured recovery time and a measured recovery point is on file.

*Supporting evidence:*
- `docs/security/BACKUP_RESTORE_VALIDATION.md` — backup configuration and the provisioning drills
- `docs/operations/ROLLBACK_VALIDATION.md` — rollback procedure evidence

---

## 5. Infrastructure Posture Summary

| Dimension | Posture |
|-----------|---------|
| Database schema integrity | Versioned migrations; SHA-256 manifest for 97 of them |
| Tenant data isolation | ✅ Org-scoped all data paths |
| Restore of a backup | Provisioning observed; data reconciliation and recovery time not measured |
| Infrastructure topology documentation | ✅ Present |
| Canadian region deployment support | ✅ Configurable |

---

*See also: [SECURITY_AND_PRIVACY_OVERVIEW.md](./SECURITY_AND_PRIVACY_OVERVIEW.md)*
