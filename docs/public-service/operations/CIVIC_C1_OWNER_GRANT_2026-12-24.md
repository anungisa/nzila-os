# CIVIC / CLEAR / SAGE — C1 owner grant record

**Record:** CCS-C1-GRANT-2026-12-24  
**Programme:** CCS-UDP-01  
**Worktree:** `C:\APPS\nzila-os.worktrees\civic-ccs-phase0`  
**Source of truth:** `https://github.com/anungisa/nzila-os` `main` at `30a11767d8b8c61f191faeb8429724884b77faa4`  
**Grant date:** 2026-12-24  
**Owner:** Aubert Nungisa  
**Owner decision:** `ACCEPT_C1_AS_SCOPED`  
**Status:** `C1_GRANTED_AS_SCOPED` (development authorization only)

This record captures the owner grant of scoped C1. It is the development-authorization instrument for CIVIC/CLEAR/SAGE implementation under the bounds below. It does not amend machine doctrine, unlock the frozen synthetic kernel, admit a private fictional demonstration, admit a client, deploy production, or release the product.

Companion instruments:

- `CIVIC_C1_AUTHORIZATION_PACKET_DRAFT_2026-12-24.md` — packet updated in place to record this grant
- `CIVIC_C1_DOCTRINE_AMENDMENT_PROPOSAL_2026-12-24.md` — required later machine-contract amendment; not implemented by this grant
- `CIVIC_CLEAR_SAGE_CEILING_FREEZE_2026-11-23.md` — C0 accepted design ceiling
- `CIVIC_CLEAR_SAGE_PARALLEL_DELIVERY_ROADMAP_2026-11-23.md` — accepted delivery lanes
- `CIVIC_CLEAR_SAGE_ADVERSARIAL_ACCEPTANCE_2026-11-23.md` — C0 acceptance tests remain unexecuted

The stale checkout `C:\APPS\nzila-os` was not used and was not modified.

---

## 1. Exact scope

C1 authorizes bounded CIVIC/CLEAR/SAGE **development** only.

The owner continuation mandate CCS-UDP-01 directs later work toward Phases 1–9 and C4 production-equivalent acceptance on isolated synthetic infrastructure. That direction is an execution mandate for later authorized work. It is not:

- client admission;
- public product launch;
- production deployment;
- permission to process real institutional data;
- private fictional demonstration admission;
- C4 acceptance;
- C5 client grant;
- C6 release grant.

C1 is not C2 core proof, C3 product acceptance, C4 operations acceptance, C5 client admission, or C6 release.

### Three-way distinction

| Class | Meaning | Disposition under this grant |
| --- | --- | --- |
| (a) Protected-shell development | Permission to develop the CIVIC product shell, separate from the frozen synthetic kernel, plus the named SAGE paths | **GRANTED** under synthetic/fictional bounds |
| (b) Private fictional demonstration | Permission to execute a private fictional demonstration | **NOT YET** a release or demo admission. Remains a later gate |
| (c) Product release | Permission to release CIVIC or SAGE as a product | **NOT GRANTED**. CIVIC public launch and SAGE external launch remain `NO_GO` |

C5 and C6 remain separate grants. C4 acceptance remains an owner decision.

---

## 2. Permitted environments

| Environment | Disposition |
| --- | --- |
| Local synthetic / contract fixtures | Permitted for scoped C1 development. Not a deployed-truth claim |
| Dedicated SAGE staging | The only environment this grant may name for later deployed SAGE proof. This recording pass does not deploy it |
| Union Eyes staging | Not permitted |
| Production | Not permitted |
| Public CIVIC hosting | Not permitted |

B-005 staging deployment / data plane remains open until separately verified. This grant does not close B-005, apply migrations, or claim a live SAGE revision.

---

## 3. Data classes

**Permitted data class:** `FICTIONAL_SYNTHETIC_ONLY`.

Permitted records are invented demonstration records only, including:

- P01 — Alder Civic Services Office
- R01 — Harbour Professional Councils
- S01 — Intergovernmental Health Secretariat
- one synthetic professional-services accountability chain

All such records must be labelled as simulated / fictional.

**Excluded data classes:**

- real institutional, government, customer, or client records;
- personal data, employee records, privileged records, clinical records, or live source-system extracts;
- real people as runtime fixtures;
- production databases as a CIVIC/SAGE data plane.

Personas permitted under this grant are fictional demonstration operators only.

---

## 4. Affected paths

Allowed development paths:

| Path | Bound |
| --- | --- |
| `packages/sage-core` | Additive institutional modules only. Consume existing neutral platform contracts. No Union Eyes runtime import |
| `apps/platform-admin` SAGE surfaces | `apps/platform-admin/lib/sage`, `apps/platform-admin/app/sage`, `apps/platform-admin/app/api/sage`, plus separately serialized SAGE migrations if later authorized |
| `apps/civic` product shell | Product UX / shell only, after this grant, and only as a path separate from the frozen synthetic kernel |

Not affected / not authorized by this grant:

| Path | Bound |
| --- | --- |
| `apps/civic/src/kernel.ts` | Frozen. Must remain unchanged. `syntheticOnly` and `assertRuntimeAuthorization()` stay in force |
| `apps/civic/src/authorization.ts` and historical Slice 0–2 proof source | Terminated archive. Not a current execution grant |
| `apps/union-eyes` | No writes. No UE Step 2 / PR 27. No UE runtime import |
| First-touch CIVIC feedback-only pages | Unchanged |
| `packages/institutional-governance-graph` | Read/projection substrate only |

Any path not named above remains out of scope. Extra surfaces require `STOP_AND_REPORT_SCOPE_EXTENSION_REQUIRED`.

This recording pass does not start CIVIC product UI, SAGE feature work, staging deploy, Azure, DNS, or Union Eyes changes.

---

## 5. Prohibited operations

The following remain prohibited unless a later separate owner decision expressly changes them:

- Any write to `apps/union-eyes`.
- Union Eyes Step 2 work, branches, PR 27, or collision with active UE ownership.
- Importing Union Eyes runtime, UE authority ontology, UE member/case/federation resource policies, or UE customer-authority rules into SAGE or CIVIC.
- Unlocking, weakening, copying-to-production, or promoting `apps/civic/src/kernel.ts`.
- Stripping `syntheticOnly` or `assertRuntimeAuthorization()` from the synthetic kernel.
- Real institutional data or any excluded data class in §3.
- Production deploy of CIVIC or SAGE.
- Public CIVIC launch, buyer-facing live availability claims, or disguised pilot on first-touch surfaces.
- Changing first-touch CIVIC pages away from feedback-only posture:
  - `docs/public-service/civic-thesis.md`
  - `docs/public-service/civic-faq.md`
  - `docs/public-service/civic-one-page-brief.md`
  - `docs/public-service/forwardable/civic-one-page-brief-executive.md`
- Adding a live public CIVIC route while machine runtime remains closed.
- Reusing expired or revoked Slice 0 / 1 / 2 grants.
- Authorizing Slice 3.
- Setting `runtimeAuthorization.authorized` to `true`.
- Treating this grant as a silent doctrine-contract amendment.
- Hiding CIVIC runtime in Union Eyes or routing aliases to evade the machine contract.
- Independent CLEAR scoring, CIVIC scoring ladders, rankings, or leaderboards.
- Autonomous institutional decisioning, AI self-attestation, or unreviewed AI as institutional output.
- P5 network sale, cross-institution intelligence, personnel surveillance, or individual performance scoring.
- Merging OCI draft PRs #6–#25.
- Executing terminated CIVIC proof commands.

C01 remains open. Moving from research / feedback-only outreach to a synthetic demo and buyer-facing CIVIC software still requires an explicit separate positioning and authorization amendment.

---

## 6. Machine authority at grant time

| Control | Value after this grant |
| --- | --- |
| `runtimeAuthorization.authorized` | `false` |
| Doctrine contract | Unchanged |
| `apps/civic/src/kernel.ts` | Unchanged; blob `68faf8d10535be05f2ca855eb25cd172ea333d8e` |
| `CIVIC_PRODUCT_GO_LIVE` | `NO_GO` |
| SAGE external launch | `NO_GO` |
| Slice 0 / 1 / 2 | Terminated; not reused |
| Slice 3 | Unauthorized |

The current doctrine contract cannot safely express this scoped C1 grant. `runtimeAuthorization.authorized` is a general boolean. The validator fail-closes unless that value is exactly `false`. Historical Slice 0–2 grants remain recorded and terminated. There is no product-shell field, no fictional-demo field, and no release field.

A boolean flip of `authorized` to `true` would be an unrestricted runtime signal. It would not name the product shell, would not keep the frozen kernel locked as a separate path, and would not keep public product runtime closed. This grant therefore leaves `authorized` `false` and records a doctrine-amendment proposal instead of implementing a machine change.

Until that later owner-authorized amendment:

- machine enforcement continues to treat new `apps/civic` runtime as unauthorized;
- archive review continues to freeze `apps/civic` proof source, including `kernel.ts`;
- later product-shell work remains blocked at the machine gate even though this owner grant records development permission.

---

## 7. Later execution prerequisites not closed by this grant

The continuation mandate also requires later reconciliation of migration, testing, staging infrastructure, governance, and CI ownership, without expanding into Union Eyes. Those items are not executed in this recording pass.

Still outstanding before protected product-shell code can proceed safely:

1. Owner-authorized doctrine amendment that keeps `authorized=false`, keeps the frozen kernel locked, keeps public runtime closed, and names the product-shell path separately.
2. Designation of the shared integration owner for schema, identity, audit, and method API changes.
3. Enumeration of affected migrations and interfaces.
4. Fresh source/deployed inventory, including B-005.
5. Separate later gates for private fictional demonstration, C4 acceptance, C5 client admission, and C6 release.

---

## 8. Owner attestation

**Owner:** Aubert Nungisa  
**Decision:** `ACCEPT_C1_AS_SCOPED`  
**Decision date:** 2026-12-24  
**Grant status:** `C1_GRANTED_AS_SCOPED` (development authorization only)

Protected-shell development is granted under the bounds in this record. Private fictional demonstration is not yet admitted. Product release is not granted.

---

## 9. Recording attestation

- HEAD verified at `30a11767d8b8c61f191faeb8429724884b77faa4`.
- Doctrine contract unchanged; `runtimeAuthorization.authorized` remains `false`.
- `apps/civic/src/kernel.ts` unchanged.
- `apps/union-eyes` unchanged.
- No commit, push, deploy, Azure, or DNS change.
- No CIVIC proof commands run.
- No CIVIC product UI, SAGE feature work, or staging deploy started.
