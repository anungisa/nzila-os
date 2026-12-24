# CIVIC / CLEAR / SAGE — Phase 0 source-to-reality baseline

**Record:** CCS-PHASE0-2026-12-24  
**Worktree:** `C:\APPS\nzila-os.worktrees\civic-ccs-phase0`  
**Source of truth:** `https://github.com/anungisa/nzila-os` branch `main`  
**Inventory date:** 2026-12-24  
**Scope:** Phase 0 baseline inventory only. This document records current source, historical gates, and read-only deployment observations. It does not amend doctrine, rewrite the 2026-11-23 ceiling/roadmap/adversarial records, authorize runtime, or claim deployment.

The stale checkout `C:\APPS\nzila-os` was not used as the implementation base and was not modified.

Companion Phase 0 records in this same directory:

- `OCI_CIVIC_DESIGN_INPUT_REGISTER_2026-12-24.md` — unmerged OCI draft PRs #6–#25 recorded as design input only
- `CIVIC_C1_AUTHORIZATION_PACKET_DRAFT_2026-12-24.md` — C1 packet, status `DRAFT_PENDING_OWNER_GRANT`

---

## 1. Current main SHA and date

| Field | Value | Evidence |
|---|---|---|
| Remote | `https://github.com/anungisa/nzila-os.git` | `git remote -v` in this worktree |
| Branch | `main` tracking `origin/main` | `git status -sb` |
| HEAD SHA | `30a11767d8b8c61f191faeb8429724884b77faa4` | `git rev-parse HEAD`; matches `gh api repos/anungisa/nzila-os/commits/main` |
| Commit date | `2026-11-28T10:08:07Z` (`2026-11-28T05:08:07-05:00`) | `git log -1` |
| Subject | Merge pull request #1327 from anungis437/fix/ue-s202-installer-receipt | `git log -1` |
| Expected SHA check | **MATCH** | Expected `30a11767d8b8c61f191faeb8429724884b77faa4` |

GitHub commit metadata for this SHA was also fetched from `https://github.com/anungisa/nzila-os/commit/30a11767d8b8c61f191faeb8429724884b77faa4`.

The 2026-11-23 ceiling freeze records an earlier baseline SHA `c103aa2fd5f90011f6aa4bfb8a45cdf37910f786`. Current `main` is later than that design freeze.

---

## 2. CIVIC state

### 2.1 `apps/civic` contents

This worktree contains a bounded synthetic proof tree, not a Next.js product app:

- `apps/civic/README.md`
- `apps/civic/package.json` (`@nzila/civic`, description: “CIVIC local synthetic Slice 0 proof only; no production or deployment authorization.”)
- `apps/civic/maturity.json`
- `apps/civic/control-manifest.json`
- `apps/civic/src/kernel.ts`, `authorization.ts`, `scenario.ts`, `proof.ts`
- `apps/civic/src/slice1/*`, `apps/civic/src/slice2/*`
- `apps/civic/tests/slice0.test.ts`, `tests/slice1/*`, `tests/slice2/*`

There is no `apps/civic/app` route tree.

`apps/civic/src/kernel.ts` marks scoped objects `syntheticOnly: true` and separates actor, position, instrument, delegated authority, evidence categories, interpretation, intervention, measures, and human decision. `apps/civic/src/authorization.ts` calls `assertCivicSlice0Authorized`. Slice 1 and Slice 2 authorization modules call their historical slice assertions.

### 2.2 README claims

`apps/civic/README.md` states:

- “The product remains in discovery / market engagement. **CIVIC_PRODUCT_GO_LIVE = NO_GO.**”
- Slice 0, Slice 1, and Slice 2 proofs “were accepted with limitations and their execution permissions are terminated.”
- “They are historical proof source, not a deployed application or an approved real pilot. No Slice 3 is authorized.”
- “Do not run proof commands as part of archival qualification.”

This Phase 0 inventory did **not** run terminated CIVIC proof commands.

### 2.3 Doctrine `runtimeAuthorization.authorized`

Machine authority: `governance/foundations/civic-oci-doctrine.contract.json`

```json
"runtimeAuthorization": {
  "authorized": false,
  "applicationRoot": "apps/civic",
```

Historical slice grants remain recorded and expired or revoked:

- Slice 0: `effectiveAt` 2026-10-10, `expiresAt` 2026-10-17, `dataBoundary` `SYNTHETIC_ONLY`, `production` false, `deployment` false
- Slice 1: `expiresAt` 2026-10-17, same synthetic/non-production limits
- Slice 2: `expiresAt` 2026-10-19, `revokedAt` `2026-10-12T20:28:37.5704126+00:00`, `slice3` false

`scripts/lib/civic-oci-doctrine.ts` requires `runtimeAuthorization.authorized !== false` to fail closed. Contract tests in `tooling/contract-tests/civic-oci-doctrine-integrity.test.ts` expect `authorized` to be `false`.

### 2.4 Last `apps/civic` commit

```
SHA=91fba08475a8981622f0ef55ae86bf810ac8a3a1
DATE=2026-10-17T03:14:22-04:00
SUBJECT=fix(civic): reconcile terminated proof archive with current main
```

### 2.5 GO_LIVE status

| Source | Statement |
|---|---|
| `apps/civic/README.md` | `CIVIC_PRODUCT_GO_LIVE = NO_GO` |
| `docs/public-service/operations/civic-archive/CIVIC_CURRENT_DISPOSITION.md` | `CIVIC_PRODUCT_GO_LIVE = NO_GO`. Synthetic Slices 0, 1 and 2 remain terminated. |
| `docs/public-service/operations/CIVIC_CLEAR_SAGE_CEILING_FREEZE_2026-11-23.md` | Existing `CIVIC_PRODUCT_GO_LIVE = NO_GO`, `runtimeAuthorization.authorized = false` and SAGE external launch `NO_GO` remain effective. |
| `governance/portfolio/product-catalog.json` civic entry | `status: incubating`, `deployment: internal`, `gtm_posture: hold`, `proof_level: none`, `pilots: 0` |
| `apps/civic/maturity.json` | `status: incubating`, `exposure: internal`, `gtm_posture: hold`, `proof_level: none` |
| `apps/civic/control-manifest.json` | exception reason: “Catalog/registry placeholder only — no runtime code, no routes, no data.” |

CIVIC remains unauthorized for general runtime, production, real institutional data, and Slice 3.

---

## 3. SAGE source inventory

SAGE source exists on this `main`. Historical “future-only” prose is not the implementation inventory.

### 3.1 `packages/sage-core`

Package: `@nzila/sage-core` `0.1.0`, entry `packages/sage-core/src/index.ts`.

`packages/sage-core/src/index.ts` re-exports:

- types, permissions, audit events, boundary profile, invariants, access model
- service context/errors, repository, audit sink, services
- export scope/package/store
- SQL client, Postgres mappers/repository
- delivery types/identity/notifier/encryption/dispatcher, recipient context, delivery services, rate limiter
- records types/lifecycle/services
- synthesis context, claim chain, institutional context

`packages/sage-core/package.json` `exports` map includes the core modules above. Delivery, records, notification, and export-store modules are reachable through the package root even where they are not listed as separate subpath exports.

Implemented capabilities evidenced by exported service functions:

| Area | Evidence |
|---|---|
| Workspace, membership, roles, evidence authorization | `packages/sage-core/src/services.ts`: `createSageWorkspace`, `authorizeSageWorkspaceAccess`, `listSageWorkspaces`, `addSageWorkspaceMember`, `assignSageRole`, `grantSageEvidenceAuthorization`, … |
| Evidence sources/items | `createSageEvidenceSource`, `classifySageEvidenceSource`, `createSageEvidenceItem`, `linkSageEvidenceItem` |
| Governance | `addSageBoundaryFlag`, `reviewSageBoundaryFlag`, `resolveSageBoundaryFlag`, `addSageReviewNote`, `createSageDecisionRecord` |
| Controlled export | `requestSageExport`, `approveSageExport`, `denySageExport`, `generateSageExportPackage` |
| Recipient delivery | `packages/sage-core/src/delivery-services.ts`: recipients, requests, approval, invitation, grants, receipts, revoke, claim, acknowledge |
| Records lifecycle | `packages/sage-core/src/records-services.ts`: retention, legal hold, destruction request/approve/deny/execute |
| Authorization-before-context | `packages/sage-core/src/synthesis-context.ts`, `institutional-context.ts` (no generative AI product surface today) |
| Permissions | `packages/sage-core/src/permissions.ts` `SAGE_PERMISSIONS` including export, delivery, retention, legal hold, destruction |
| Boundaries | `packages/sage-core/src/index.ts`: no automated decisions, no scoring/ranking, no certification, no public availability/procurement claim |

Last `packages/sage-core` commit on this main:

```
5e99cb0ca3fefd5bf727b7dae2d672d8d154ef9e  2026-10-25T23:56:34-04:00
fix(deps): clear the high-severity advisories on PR #996
```

Root SAGE SQL migrations present: `migrations/0032_sage_phase_1_access_domain_lock.sql` through `migrations/0044_sage_phase_8b_destruction_attempts.sql`.

### 3.2 `apps/platform-admin` SAGE pages

`apps/platform-admin/package.json` depends on `@nzila/sage-core`. `next.config.ts` transpiles `@nzila/sage-core`.

Pages (`apps/platform-admin/app/sage/`):

- `page.tsx` — workspace index
- `[workspaceId]/page.tsx` — workspace overview
- `[workspaceId]/evidence/page.tsx`
- `[workspaceId]/governance/page.tsx`
- `[workspaceId]/exports/page.tsx`
- `[workspaceId]/delivery/page.tsx`
- `error.tsx`, `loading.tsx`
- components under `app/sage/components/` for workspace create, evidence, exports/records lifecycle, and governance

Localization namespaces exist in `apps/platform-admin/messages/{en,en-CA,fr,fr-CA}.json`: `sage`, `sageEvidence`, `sageGovernance`, `sageExports`, `sageRecords`, `sageDelivery`.

### 3.3 `apps/platform-admin/lib/sage`

48 files, including:

- runtime/composition: `runtime.ts`, `sql-adapter.ts`, `audit-adapter.ts`, `route-helpers.ts`, `idempotency.ts`
- services: `workspace-service.ts`, `evidence-service.ts`, `governance-service.ts`, `export-service.ts`, `delivery-service.ts`, `records-service.ts`
- schemas/views/adapters for the same domains
- `__tests__/` covering routes, schemas, runtime actor classification, accessibility, and interaction

`lib/sage/runtime.ts` fail-closes actor classification: missing or unknown `authenticationType`/`actorKind` is rejected and is never defaulted to `human`. `createSageServiceContext` is used by the SAGE service wrappers.

`lib/page-org-context.ts` and `lib/org-scope-guard.ts` both set trusted `authenticationType: 'interactive_user'` on verified operator context.

### 3.4 SAGE API routes

37 handlers under `apps/platform-admin/app/api/sage/`:

- workspaces list/create, workspace get, summary, institutional-context
- evidence sources/items, classify, link
- review notes, boundary flags, resolve, decisions
- export requests (create/get/approve/deny/generate), export packages (list/get/download)
- retention, legal holds, hold release, destruction requests/approve/deny/evidence
- delivery recipients, requests, approve/deny/issue, grants, receipts, revoke

3 internal handlers under `apps/platform-admin/app/api/internal/sage/`:

- `notifications/readiness/route.ts`
- `notifications/dispatch/route.ts`
- `destruction/[requestId]/execute/route.ts`

Public SAGE API routes use `withOrgScope` / `withOrgWrite` from `lib/org-scope-guard.ts`.

Last commit touching SAGE-owned platform-admin paths (`lib/sage`, `app/sage`, `app/api/sage`, `app/api/internal/sage`):

```
5e99cb0ca3fefd5bf727b7dae2d672d8d154ef9e  2026-10-25T23:56:34-04:00
```

### 3.5 Implemented vs undeployed

| Layer | State on this main |
|---|---|
| Repository SAGE domain (`packages/sage-core`) | **IMPLEMENTED** in source |
| Operator UI, lib, and API (`apps/platform-admin`) | **IMPLEMENTED** in source |
| SAGE SQL migrations 0032–0044 | **PRESENT** in source |
| SAGE-enabled staging proof / isolated data plane | Historical B-005 remains open; current live SAGE revision and `sage_%` table presence **unverified** in this Phase 0 pass (see §7) |
| External SAGE launch | Historical operative decision **NO_GO** (`docs/public-service/operations/proof-runs/005-sage-operational-launch-evidence/08-launch-decision.md`) |

Source existence is not deployment proof and is not launch authorization.

---

## 4. Historical SAGE gates (proof-run 005)

Source: `docs/public-service/operations/proof-runs/005-sage-operational-launch-evidence/07-gate-reassessment.md`

No gate status changed from 004 to 005.

| Gate | Name | 005 status |
|---|---|---|
| G1 | Architecture & doctrine | PASS |
| G2 | Authorization & tenant isolation | PASS |
| G3 | Evidence integrity & auditability | PASS |
| G4 | Human review & decision control | PASS |
| G5 | Export immutability & approval | PASS |
| G6 | Recipient delivery security | PASS_WITH_CONDITIONS |
| G7 | Notification operational resilience | PASS_WITH_CONDITIONS |
| G8 | Retention & legal holds | PASS |
| G9 | Controlled destruction | PASS_WITH_CONDITIONS |
| G10 | Privacy & data minimization | PASS_WITH_CONDITIONS |
| G11 | Accessibility & bilingual parity | NOT_PROVEN |
| G12 | Observability & incident response | NOT_PROVEN |
| G13 | Backup & restoration | NOT_PROVEN |
| G14 | Performance & reliability | PASS_WITH_CONDITIONS |
| G15 | Documentation & operator readiness | PASS_WITH_CONDITIONS |

Summary recorded in that file: PASS 6 (G1–G5, G8); PASS_WITH_CONDITIONS 6 (G6, G7, G9, G10, G14, G15); NOT_PROVEN 3 (G11, G12, G13); FAIL 0.

Open blockers:

| Id | Severity | Description | Status |
|---|---|---|---|
| B-001 | BLOCKER | Observability wiring and telemetry proof | open |
| B-002 | BLOCKER | Incident alerting and drill | open |
| B-003 | BLOCKER | Backup restoration round-trip | open |
| B-004 | HIGH | Accessibility (deployed + manual pass) | open |
| B-005 | BLOCKER | No SAGE-enabled staging proof deployment / data plane | open |

`08-launch-decision.md` records operative authorized decision **NO_GO**, external production authorized **false**.

These are historical proof-run records. This Phase 0 inventory did not re-execute those proofs.

---

## 5. November 23 C0 documents present on this main

All three files exist on SHA `30a11767d8b8c61f191faeb8429724884b77faa4`. They were added by:

```
d491622468ffc66af6c110902e64084e3a6b32ed  2026-11-23T07:21:04-05:00
docs(civic): accept CIVIC/CLEAR/SAGE product ceiling and parallel delivery baseline
```

This Phase 0 record does not rewrite them.

### 5.1 Ceiling

Path: `docs/public-service/operations/CIVIC_CLEAR_SAGE_CEILING_FREEZE_2026-11-23.md`

Quoted decision states:

- Header: “**Decision state:** ACCEPTED_BY_OWNER on 2026-11-23”
- “**C0 Design: ACCEPTED_BY_OWNER (2026-11-23).**”
- “**C1 Authorization:** Owner-authorized bounded implementation scope clears CIVIC constitutional guard”
- “C1 implementation authorization must explicitly name scope, allowed paths/actions, data boundary and environment; nothing in this document changes it.”
- “Current CIVIC runtime permission is false”

C0 is accepted. C1 is defined as a later authorization gate and is not granted by the ceiling.

### 5.2 Roadmap

Path: `docs/public-service/operations/CIVIC_CLEAR_SAGE_PARALLEL_DELIVERY_ROADMAP_2026-11-23.md`

Quoted status:

> **Status:** C0 founder-approved 2026-11-23; scoped engineering initiated in separate PRs; C1 protected CIVIC runtime remains closed · **No production authorization.**

Also: “**C0 is accepted.** Before protected CIVIC runtime code: record C1 scoped grant…”

### 5.3 Adversarial acceptance

Path: `docs/public-service/operations/CIVIC_CLEAR_SAGE_ADVERSARIAL_ACCEPTANCE_2026-11-23.md`

Quoted status:

> **Status:** C0 owner-accepted design review / acceptance tests NOT executed · … **Release/production:** NO_GO unchanged.

Disposition quotes:

- “Architecture questions: resolved into D01–D34 and accepted by founder 2026-11-23; test outcomes remain unproven until execution.”
- “Execution proof: A/E/T/O tests are specifications, not a passing suite.”

Current C0 package state on this main: **C0 accepted, C1 closed, tests not executed.**

---

## 6. Known engineering gaps named in the ceiling

### 6.1 SAGE actor-classification defect

Ceiling §8: “The SAGE page actor-classification defect (missing trusted authentication type in some manually assembled scopes) is a source-confirmed engineering blocker.”

Source confirmation on this main:

- `apps/platform-admin/lib/sage/runtime.ts` requires `authenticationType` or `actorKind`; neither present → rejected.
- `getPageOrgContext` supplies `authenticationType: 'interactive_user'`.
- Several SAGE pages drop that field and assemble `{ actorId, orgId, orgRole }` only:
  - `apps/platform-admin/app/sage/page.tsx` (workspace list)
  - `apps/platform-admin/app/sage/[workspaceId]/page.tsx`
  - `apps/platform-admin/app/sage/[workspaceId]/evidence/page.tsx`
  - `apps/platform-admin/app/sage/[workspaceId]/governance/page.tsx`
- Those scopes are passed into wrappers that call `createSageServiceContext`, which fail-closes without a trusted classification.
- Contrast: `apps/platform-admin/app/sage/[workspaceId]/exports/page.tsx` and `delivery/page.tsx` pass `result.context` / `ctx`, which includes `authenticationType`.
- API routes using `withOrgScope` receive `authenticationType` from `lib/org-scope-guard.ts`.

This Phase 0 record inventories the defect. It does not fix it.

### 6.2 B-005 staging gap

Ceiling §8: “B-005 staging deployment/data plane remains the prerequisite.”

Proof-run 005 `01-repository-vs-deployed-state.md` recorded, at that historical run:

- SAGE UI existed in the merged repository and was not deployed to staging
- staging `platform-admin` ran a pre-SAGE image
- shared staging DB had **0** `sage_%` tables

B-005 remains listed open in `07-gate-reassessment.md`. Current live table/revision state is **unverified** here (see §7).

### 6.3 Doctrine/docs that still say SAGE is future-only

Ceiling C02: “SAGE canonical future-state document says no software exists, but implementation in `packages/sage-core` and `apps/platform-admin` is real.”

Still-present future-only / no-software statements on this main:

- `docs/public-service/sage-workspace-canonical.md`: “SAGE is the future workspace direction”; “a **future workspace direction**, not a current system”; “nothing here is available or launched today.”
- `docs/public-service/sage-workspace-one-page-summary.md`: “Nothing in SAGE is available or launched today.” / “SAGE is future-facing only.”
- `docs/public-service/sage-workspace-direction.md`: “SAGE is the future workspace direction”
- `docs/public-service/civic-thesis.md`: “**SAGE** is a future workspace direction”
- `docs/public-service/operations/clear-sage-alpha-operating-kit.md`: “Any SAGE software, route, UI, or product” listed under “What does not exist today”
- `docs/public-service/operations/README.md`: “SAGE remains a future workspace architecture; this kit is the manual way to run the method before that architecture is ever built as software.”

These documents were not edited in Phase 0. Implementation truth is the source inventory in §3, not the historical future-only prose.

---

## 7. Deployment reality

Read-only checks on 2026-12-24. No Azure, DNS, GitHub, SAGE, or CIVIC deployment change was made.

### 7.1 Identities used

- GitHub CLI: logged in as `anungisa`
- Azure CLI: `az account show` → user `a_nungisa@yahoo.ca`, default subscription `Azure subscription 1` (`d562ba7f-d891-4504-a489-10917c0ebaaf`)
- Cloudflare MCP `whoami`: `a_nungisa@yahoo.ca`, account `A_nungisa@yahoo.ca's Account`

Azure MCP `subscription_list` returned a different subscription id (`594b74d1-5daa-43b6-a2f9-b001025aef96`, display name `Subscription 1_the button`). Azure CLI reported that id as not found. Resource inventory below is from the yahoo Azure CLI subscription only. The MCP-only subscription was **not** inventoried.

### 7.2 Azure (yahoo CLI subscription) — read-only

`az resource list` query for names containing `sage`, `civic`, `platform-admin`, or `jollydune` returned `[]`.

`az containerapp list` returned:

- `nzila-os-web-prod`
- `nzila-ue-v2-staging-clamav`, `nzila-ue-v2-staging-app`
- `nzila-os-partners-prod`, `nzila-os-console-prod`, `nzila-os-abr-prod`, `nzila-os-cfo-prod`, `nzila-os-flow-prod`
- `nzila-ue-prod-clamav`, `nzila-ue-prod-app`

No container app named for SAGE, CIVIC, or platform-admin was present in that list.

`nzila-canada-os-staging-rg` currently contains only:

- `nzila-os-staging-law`
- `nzila-os-staging-env`
- `nzila-os-staging-db`

No SAGE or CIVIC app resource was listed in that group. Database catalog contents (`sage_%` tables) were **not** queried.

### 7.3 Cloudflare DNS — read-only

Zones on the yahoo Cloudflare account: `nzilaventures.com`, `unioneyes.app`. No Workers scripts and no Pages projects were listed.

`nzilaventures.com` has **no** `civic` or `sage` hostname. `civic.nzilaventures.com` did not resolve.

`admin.nzilaventures.com` and `staging-admin.nzilaventures.com` CNAME to `nzila-os-platform-admin.jollydune-88c1e97f.canadacentral.azurecontainerapps.io`. That hostname currently resolves in public DNS to `20.175.163.48`. The corresponding container app was **not** present in the yahoo Azure CLI resource list above.

A later attempt to inspect live `/sage` response bodies was not completed. HTTP status alone is not treated as proof that SAGE routes are deployed. Live SAGE route identity, image SHA, and environment composition remain **unverified**.

### 7.4 What this inventory does not claim

- No claim that yahoo Azure currently hosts a SAGE or CIVIC application resource.
- No claim that B-005 is closed.
- No claim that historical proof-run 005 staging observations are still the live state.
- No claim that platform-admin `/sage` is or is not serving the merged SAGE UI.

Historical proof-run 005 remains the last recorded SAGE operational deployment assessment in this repository. Fresh deployed verification is still required before any staging, demo, or production claim.

---

## 8. Phase 0 authorization statement

**Phase 0 does not grant C1, staging, demo, or production.**

This baseline:

- does not set `runtimeAuthorization.authorized` to true
- does not authorize CIVIC Slice 3, real institutional data, or CIVIC GO_LIVE
- does not close B-001 through B-005 or change G1–G15
- does not execute the November 23 A/E/T/O acceptance tests
- does not authorize SAGE external launch
- does not authorize a fictional demo, client pilot, or production release

C0 remains the accepted design ceiling. C1 remains closed. SAGE source exists and remains undeployed as a proven operational surface until separately verified and authorized. CIVIC remains `NO_GO`.
