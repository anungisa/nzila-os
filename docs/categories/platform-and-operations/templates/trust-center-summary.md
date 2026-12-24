# Union Eyes — Trust Center Summary

> **WITHDRAWN — do not share.** Not approved for buyers. The capability registry
> (`apps/union-eyes/lib/reality/capability-registry.ts`) decides what the product does, and the gate `UE_SAAS_OPERATIONAL_READINESS`
> reads `NO_GO` (see `docs/union-eyes/README.md`). Nzila can share this document again only after each row is checked against the registry
> and the founder approves it.

> **Document type:** Trust Center Summary  
> **Generated:** {{GENERATED_AT}} · Git SHA {{GIT_SHA}}  
> **Classification:** Internal draft

---

## 1. Security Posture

Union Eyes is built on the Nzila OS platform with defence-in-depth:

- **Zero trust architecture:** Every request is authenticated and org-scoped
- **Row-level security:** PostgreSQL RLS enforced at database layer — not at application layer
- **Audit-first design:** Every action writes an immutable, hash-chained audit event
- **Secret management:** Azure Key Vault with 90-day auto-rotation

Development security gates run on every pull request:

- On every pull request: Gitleaks and TruffleHog (secrets), CodeQL (source code), Trivy (third-party components). Weekly: DAST

---

## 2. Identity & Access Controls

| Control | Implementation |
|---------|---------------|
| SSO | Microsoft Entra ID |
| MFA | Enforced via Entra policy |
| SCIM | User provisioning built, off until an administrator issues a token; no run with a real identity provider on file |
| RBAC | 5 tiers: member → steward → LRO → officer → admin |
| Privileged access review | Quarterly attestation (`reports/compliance/access-review/`) |
| Session tokens | JWT; secure rotation |

---

## 3. Data Isolation

Every database query includes `org_id = ?` at the query layer AND is enforced
by PostgreSQL RLS at the database layer. A misconfigured query cannot return
cross-org data — the database enforces the boundary independently.

Evidence sealing uses AES-256 HMAC on every evidence pack export. The HMAC key
is stored in Azure Key Vault; the seal is verified on every download.

---

## 4. Business Continuity & Restore Drills

| Metric | Target |
|--------|--------|
| RTO | ≤ 4 hours |
| RPO | ≤ 1 hour (continuous PITR) |
| Backup retention | 35 days PITR + 90-day pg_dump + 7-year evidence |

**Drill cadence:** Quarterly reminder; no owner and no completed record on file  
**DR runbooks:** Published in `docs/union-eyes/dr/` (5 runbooks)  
**Evidence artifacts:** `reports/dr/` — available under NDA  
**Last drill:** {{DRILL_DATE}} (evidence-mode; infrastructure confirmed)  
**Next live staging drill:** {{NEXT_DRILL_DATE}}

---

## 5. Monitoring & Performance

| Tool | Coverage |
|------|---------|
| Sentry | Error tracking, session replay, performance |
| OpenTelemetry | Distributed traces |
| Azure Application Insights | Infrastructure + uptime monitoring |
| Per-route dashboards | In progress (target {{OBSERVABILITY_TARGET}}) |

Uptime target: 99.9% (no contractual SLA yet — we do not overclaim).

---

## 6. Development Security Gates

| Gate | Frequency |
|------|-----------|
| Gitleaks secret scan | Every commit (pre-commit + CI) |
| CodeQL SAST | Every pull request |
| Trivy scan of third-party components | Every pull request |
| Dependabot | Weekly |
| DAST | Weekly |
| SBOM (CycloneDX) | Every release |

---

## 7. Maturity Roadmap

| Area | Status | Target |
|------|--------|--------|
| Backup / restore | Progressing (runbooks live; live drill pending) | {{BACKUP_TARGET}} |
| Observability | Partial (Sentry + OTEL; route dashboards in progress) | {{OBSERVABILITY_TARGET}} |
| Access reviews | Partial (framework live; CI enforcement in progress) | {{ACCESS_REVIEW_TARGET}} |
| Contract tests | Partial | {{CONTRACTS_TARGET}} |
| SOC 2 Type I | Not done | No date set |
| SOC 2 Type II | Not done | No date set |

We publish our gaps and target closure dates. We do not overclaim certifications
we have not received.

---

## 8. Contact

**Security enquiries:** security@  
**Procurement / NDA requests:** partnership@  
**Technical diligence:** Available on request for enterprise reviews

---

_Generated from source-of-truth on {{GENERATED_AT}} · Git SHA {{GIT_SHA}}_
