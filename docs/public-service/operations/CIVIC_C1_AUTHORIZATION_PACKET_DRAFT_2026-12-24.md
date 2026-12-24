# CIVIC / CLEAR / SAGE — Phase 1 C1 Authorization Packet

**Artifact type:** Internal governance authorization packet with recorded owner grant  
**Packet version:** 1.0-GRANTED-AS-SCOPED  
**Prepared:** 2026-12-24  
**Prepared for:** Aubert Nungisa, owner / founder approval authority  
**Status:** `C1_GRANTED_AS_SCOPED` (development authorization only)  
**C1 grant:** Recorded. Development of the protected product shell is authorized under the bounds in this packet and in `CIVIC_C1_OWNER_GRANT_2026-12-24.md`.  
**Machine authority change:** None. This packet does not amend `governance/foundations/civic-oci-doctrine.contract.json`.  
**Runtime flag:** `runtimeAuthorization.authorized` remains `false`.  
**Product go-live:** `CIVIC_PRODUCT_GO_LIVE = NO_GO`.  
**SAGE external launch:** `NO_GO`.

This packet originally asked the owner whether a later, separate C1 grant might authorize bounded CIVIC/CLEAR/SAGE implementation. On 2026-12-24 the owner recorded `ACCEPT_C1_AS_SCOPED`. That decision grants scoped C1 development authorization only. It is not client admission, public product launch, production deployment, fictional-demo admission, or permission to process real institutional data.

C0 design was accepted by the owner on 2026-11-23. Historical synthetic Slice 0, Slice 1, and Slice 2 grants remain terminated and are not reused.

Companion records:

- `CIVIC_C1_OWNER_GRANT_2026-12-24.md` — recorded owner grant
- `CIVIC_C1_DOCTRINE_AMENDMENT_PROPOSAL_2026-12-24.md` — bounded machine-contract amendment proposal; not implemented
- `CIVIC_CLEAR_SAGE_PHASE0_BASELINE_2026-12-24.md` — Phase 0 inventory
- `OCI_CIVIC_DESIGN_INPUT_REGISTER_2026-12-24.md` — unmerged OCI draft PRs #6–#25 as design input only

---

## 1. Source baseline

Source of truth for this packet is `https://github.com/anungisa/nzila-os` `main`.

| Item | Verified state on 2026-12-24 |
| --- | --- |
| Repository | `anungisa/nzila-os` |
| `main` SHA | `30a11767d8b8c61f191faeb8429724884b77faa4` |
| `main` commit date | 2026-11-28T10:08:07Z |
| C0 acceptance commit | `d491622468ffc66af6c110902e64084e3a6b32ed` (2026-11-23) |
| Last `apps/civic` commit | `91fba08475a8981622f0ef55ae86bf810ac8a3a1` (2026-10-17) — terminated proof archive |
| Last doctrine-contract commit | `ff0e6984e30a7e157f18a7d9bff17c4a5564d61e` (2026-10-16) |
| Doctrine blob SHA | `f23d7e700c29b9ef1a358493450ca2bc7a0679a5` |
| `apps/civic/src/kernel.ts` blob SHA | `68faf8d10535be05f2ca855eb25cd172ea333d8e` (33345 bytes) |

Documents read from `anungisa/nzila-os` `main` for this packet:

- `docs/public-service/operations/CIVIC_CLEAR_SAGE_CEILING_FREEZE_2026-11-23.md` — C0 `ACCEPTED_BY_OWNER` on 2026-11-23; C1 required an explicit scoped grant; runtime remains false.
- `docs/public-service/operations/CIVIC_CLEAR_SAGE_PARALLEL_DELIVERY_ROADMAP_2026-11-23.md` — C0 founder-approved; C1 protected CIVIC runtime remains closed until a recorded grant and a distinct machine-contract amendment.
- `docs/public-service/operations/CIVIC_CLEAR_SAGE_ADVERSARIAL_ACCEPTANCE_2026-11-23.md` — C0 owner-accepted design review; acceptance tests not executed; production `NO_GO`.
- `governance/foundations/civic-oci-doctrine.contract.json` — machine authority for CIVIC runtime permission.
- `apps/civic/README.md` — `CIVIC_PRODUCT_GO_LIVE = NO_GO`; Slice 0–2 proofs terminated; Slice 3 unauthorized.
- `docs/public-service/operations/civic-archive/CIVIC_CURRENT_DISPOSITION.md` — general runtime, production deployment, real institutional data, and Slice 3 remain unauthorized.

This packet does not treat unmerged OCI PRs, local stale checkouts, or historical synthetic proofs as current C1 permission.

---

## 2. Current machine and product state

The following remain in force on `main` and are unchanged by this grant record.

| Control | Current value |
| --- | --- |
| `governance/foundations/civic-oci-doctrine.contract.json` → `runtimeAuthorization.authorized` | `false` |
| `runtimeAuthorization.applicationRoot` | `apps/civic` |
| `apps/civic/README.md` | `CIVIC_PRODUCT_GO_LIVE = NO_GO` |
| Archive disposition | `CIVIC_PRODUCT_GO_LIVE = NO_GO` |
| Portfolio catalog `civic` | `status: incubating`; `deployment: internal`; `gtm_posture: hold`; `pilots: 0`; `customers: 0` |
| C0 | Accepted by owner on 2026-11-23 |
| C1 | `C1_GRANTED_AS_SCOPED` — development authorization only |
| C2–C3 | Not started / not accepted |
| C4 | Production-equivalent acceptance remains an owner decision; not granted by C1 |
| C5 | Separate later grant; not granted |
| C6 | Separate later grant; not granted |
| SAGE external launch | `NO_GO` |
| CIVIC public launch | `NO_GO` |
| Slice 0 / 1 / 2 | Terminated historical proofs; not current permission |
| Slice 3 | Unauthorized |
| First-touch CIVIC posture | Feedback-only / discovery and market engagement |

Ceiling freeze §8: C1 implementation authorization must explicitly name scope, allowed paths/actions, data boundary, and environment. This packet and the companion grant record those bounds. Historical synthetic grants are not current permission.

`apps/civic/src/kernel.ts` remains a frozen synthetic reference kernel. Its `syntheticOnly` and `assertRuntimeAuthorization()` protections stay in force. This grant does not unlock, strip, promote, or copy that kernel into production.

The current machine contract cannot safely express this scoped C1 grant. A boolean flip of `runtimeAuthorization.authorized` to `true` is not a safe expression of bounded permission and is not performed. See `CIVIC_C1_DOCTRINE_AMENDMENT_PROPOSAL_2026-12-24.md`.

---

## 3. What this C1 grant is

C1 is the owner-authorized bounded implementation scope that clears the CIVIC constitutional guard for named paths, actions, data, environment, and personas. C1 is not C2 core proof, C3 product acceptance, C4 operations acceptance, C5 client admission, or C6 release.

This grant is:

- fictional / synthetic data only;
- dedicated SAGE staging only for any later deployed SAGE proof;
- fictional demonstration operators only;
- separate from first-touch CIVIC public pages, which remain feedback-only;
- separate from production, public launch, and real institutional data;
- separate from Union Eyes implementation and UE Step 2;
- separate from the frozen synthetic `apps/civic/src/kernel.ts`.

The owner continuation mandate CCS-UDP-01 directs later work toward Phases 1–9 and C4 production-equivalent acceptance on isolated synthetic infrastructure. That direction does not convert C1 into demo admission, client admission, production deployment, or public launch. C4 acceptance remains an owner decision.

### Three-way distinction

| Permission | C1 disposition |
| --- | --- |
| (a) Develop the protected product shell | **GRANTED** under synthetic/fictional bounds, after a later owner-authorized doctrine amendment names the product-shell path separately from the frozen kernel |
| (b) Execute a private fictional demonstration | **NOT YET** a release or demo admission. Private fictional demonstration remains a later gate |
| (c) Release the product | **NOT GRANTED**. CIVIC public launch and SAGE external launch remain `NO_GO` |

---

## 4. Allowed paths under this grant

These paths are authorized for scoped C1 development only. They are not a demo, staging-deploy, or release grant.

| Path | Scope under this grant | Current machine-enforcement status |
| --- | --- | --- |
| `packages/sage-core` additive institutional modules | SAGE-owned additive namespaced modules for institutional authority, provenance, contradiction, and related K1–K3 contracts. Consume existing neutral platform contracts only. | Development authorized by this grant. This recording pass does not start that feature work. |
| `apps/platform-admin` SAGE surfaces | Operator/admin SAGE surfaces already owned by SAGE: `apps/platform-admin/lib/sage`, `apps/platform-admin/app/sage`, `apps/platform-admin/app/api/sage`, plus separately serialized SAGE migrations if later authorized. | Development authorized by this grant. This recording pass does not start that feature work. |
| `apps/civic` product shell | CIVIC product UX / shell only after this recorded C1 grant, and only as a product shell separate from the frozen synthetic kernel. | Development authorized by this grant. Machine contract still fail-closes new `apps/civic` runtime until a later owner-authorized doctrine amendment. Frozen `apps/civic/src/kernel.ts` remains locked. |

Lane mapping from the accepted roadmap:

- Lane A — Platform SAGE truth: `packages/sage-core`, `apps/platform-admin` SAGE surfaces.
- Lane B — Institutional authority and provenance: additive modules under `packages/sage-core`.
- Lane C — CLEAR method and executive accountability: method-consuming packages and SAGE service extensions after interface freeze.
- Lane D — CIVIC product UX: `apps/civic` product shell only, separate from the frozen synthetic kernel, and only after the doctrine contract is amended to name that path.
- Lanes E–H — configuration, operations, fictional demonstration, and integration, still fictional-only and still not a client or production grant.

`packages/institutional-governance-graph` remains a read/projection substrate. It is not a write or approval authority path.

Any path not named in this grant remains out of scope. Extra surfaces require `STOP_AND_REPORT_SCOPE_EXTENSION_REQUIRED`.

This recording pass does not start CIVIC product UI, SAGE feature work, staging deploy, Azure, DNS, or Union Eyes changes. Later execution also needs reconciliation of migration, testing, staging infrastructure, governance, and CI ownership, without expanding into Union Eyes.

---

## 5. Prohibited actions

The following remain prohibited under this grant unless a later separate owner decision expressly changes them.

- Any write to `apps/union-eyes`.
- Union Eyes Step 2 work, branches, or collision with active UE ownership.
- Importing Union Eyes runtime, UE authority ontology, UE member/case/federation resource policies, or UE customer-authority rules into SAGE or CIVIC.
- Unlocking, weakening, copying-to-production, or promoting `apps/civic/src/kernel.ts`.
- Stripping `syntheticOnly` or `assertRuntimeAuthorization()` from the synthetic kernel.
- Real institutional data, customer data, personal data, employee records, privileged records, or live source-system extracts.
- Production deploy of CIVIC or SAGE.
- Public CIVIC launch, buyer-facing live availability claims, or disguised pilot on first-touch surfaces.
- Changing first-touch CIVIC pages away from feedback-only posture. Declared first-touch surfaces remain:
  - `docs/public-service/civic-thesis.md`
  - `docs/public-service/civic-faq.md`
  - `docs/public-service/civic-one-page-brief.md`
  - `docs/public-service/forwardable/civic-one-page-brief-executive.md`
- Adding a live CIVIC route while `runtimeAuthorization.authorized = false` and while no owner-authorized product-shell machine grant exists.
- Reusing expired or revoked Slice 0 / 1 / 2 grants.
- Authorizing Slice 3.
- Setting `runtimeAuthorization.authorized` to `true` by this packet or by implication.
- Amending `governance/foundations/civic-oci-doctrine.contract.json` by this packet alone. A later owner-authorized amendment is still required before machine enforcement can admit the product shell.
- Hiding CIVIC runtime in Union Eyes or routing aliases to evade the machine contract.
- Independent CLEAR scoring, CIVIC scoring ladders, rankings, or leaderboards.
- Autonomous institutional decisioning, AI self-attestation, or unreviewed AI as institutional output.
- P5 network sale, cross-institution intelligence, personnel surveillance, or individual performance scoring.
- Merging OCI draft PRs #6–#25.
- Commit, push, Azure change, or DNS change as part of this recording pass.

C01 remains open: moving from research / feedback-only outreach to a synthetic demo and buyer-facing CIVIC software requires an explicit separate positioning and authorization amendment. This grant does not make that amendment.

---

## 6. Data boundary

**Data boundary under this grant:** `FICTIONAL_SYNTHETIC_ONLY`.

Permitted records are invented demonstration records only, including the compulsory fictional journeys:

- P01 — Alder Civic Services Office
- R01 — Harbour Professional Councils
- S01 — Intergovernmental Health Secretariat
- one synthetic professional-services accountability chain

All such records must be labelled as simulated / fictional.

Excluded even under this C1 grant:

- real institutional, government, customer, or client records;
- real people as runtime fixtures;
- production databases as a CIVIC/SAGE data plane;
- informal research workbooks receiving real private, privileged, personnel, or clinical data.

External buyer consent and permission to use real data remain later, separate client-admission decisions (C5). Prospect interest is not data authorization.

---

## 7. Environment

**Environment named by this grant:** dedicated SAGE staging, for later deployed SAGE proof only. This recording pass does not deploy staging.

| Environment | C1 posture |
| --- | --- |
| Dedicated SAGE staging | Only environment this grant may name for later deployed SAGE proof |
| Union Eyes staging | Not permitted for CIVIC/SAGE C1 work |
| Production | Not permitted |
| Local synthetic / contract fixtures | Permitted for scoped C1 development; not a deployed-truth claim |
| Public CIVIC hosting | Not permitted |

Roadmap Lane F and ceiling D27 require dedicated deployed staging, canonical migrations, and later operational proof. B-005 staging deployment / data plane remains a prerequisite for later gates. This grant does not deploy staging, apply migrations, or claim that B-005 is closed.

CIVIC and SAGE keep independent environment, backlog, data, release, acceptance, and recovery from Union Eyes (ceiling D30).

---

## 8. Personas allowed under this grant

**Personas allowed:** fictional demonstration operators only.

Those operators may enact the ceiling persona set only as invented demonstration identities, for example sponsor, steward, facilitator, records custodian, reviewer, successor, tenant administrator, and denied/revoked counterparts, solely inside fictional journeys.

Not allowed under this grant:

- real institutional officials as live operators of customer data;
- real client UAT participants;
- public first-touch visitors as disguised pilot users;
- Union Eyes members, cases, or federation actors as CIVIC institutional authority;
- system or AI actors adopting, ratifying, delegating, or certifying institutional decisions.

Authentication, tenant membership, workspace role, institutional function, delegated mandate, evidence grant, and export authorization remain distinct (ceiling D08). Tenant admin without an active fictional mandate must still be refused consequential institutional action.

---

## 9. Work that this grant authorizes, and work that remains closed

SAGE remediation and contract work may proceed. `apps/civic` product-shell development is authorized by this grant as a later implementation act, separate from the frozen synthetic kernel. Machine enforcement still fail-closes new `apps/civic` runtime until the doctrine contract is amended.

Allowed under this grant, still without changing CIVIC protected runtime in this recording pass:

- SAGE-owned additive institutional modules and SAGE surface development, when a later execution pass starts that work;
- pure contract engineering for K1–K8;
- source-to-reality inventory and documentation that does not silently mutate doctrine;
- actor-classification and fail-closed analysis on SAGE surfaces, without treating that work as staging GO or demo admission;
- design fixtures that inventory the frozen synthetic kernel as a reference, without unlocking it;
- later `apps/civic` product-shell implementation only after the doctrine amendment names that path separately.

Not allowed by this grant:

- unlocking `apps/civic/src/kernel.ts`;
- live public CIVIC routes;
- treating C0 acceptance, this grant, or SAGE code existence as public CIVIC runtime permission;
- private fictional demonstration admission;
- product release.

Roadmap §8: before protected CIVIC runtime code, record the C1 scoped grant, enumerate affected migrations/interfaces, designate the shared integration owner, and verify source/deployed inventory. This packet records the owner grant. The machine-contract amendment, integration-owner designation, and source/deployed inventory verification remain outstanding.

---

## 10. Constitutional invariants that this grant preserves

This C1 grant remains bound by:

1. OCI remains the canonical method; CLEAR remains the public-service articulation of OCI evidence discipline; OCRA remains the recognition instrument; no competing CIVIC/CLEAR score.
2. Human review is authoritative; institutional adoption is required; autonomous institutional decisioning is prohibited.
3. AI may assist with drafting, synthesis, and classification only.
4. Anti-surveillance prohibitions remain: no individual ranking, institutional leaderboards, behavioural profiling, or non-consensual inference.
5. First-touch CIVIC surfaces remain feedback-only unless a separate positioning amendment is later granted.
6. Historical synthetic proofs remain historical. They are not deployed truth and not current permission.
7. One integration owner for shared schema, identity, audit, and method API changes. Union Eyes retains priority on active UE Step 1 paths.

---

## 11. What this packet does not do

This packet does not:

- set `runtimeAuthorization.authorized` to `true`;
- amend the doctrine contract;
- authorize public `apps/civic` product runtime;
- unlock `apps/civic/src/kernel.ts`;
- deploy SAGE or CIVIC;
- admit fictional demo, client pilot, or production;
- change first-touch CIVIC pages;
- authorize Union Eyes edits or UE runtime import;
- execute terminated CIVIC proof commands;
- convert C0 design acceptance into product release permission;
- grant C4, C5, or C6.

---

## 12. Owner decision recorded

**Decision owner:** Aubert Nungisa  
**Decision requested:** Accept or refuse the proposed Phase 1 C1 grant scoped in this packet.  
**Current status:** `C1_GRANTED_AS_SCOPED` (development authorization only)

Exact decision requested of Aubert:

> Do you accept or refuse C1 as scoped in this packet: bounded CIVIC/CLEAR/SAGE implementation on fictional/synthetic data only, in dedicated SAGE staging only, with fictional demonstration operators only; allowed paths limited to additive `packages/sage-core` institutional modules, `apps/platform-admin` SAGE surfaces, and the `apps/civic` product shell only after grant and separate from the frozen synthetic kernel; with `apps/union-eyes`, UE Step 2, UE runtime import, unlocking `apps/civic/src/kernel.ts`, real institutional data, production deploy, public CIVIC launch, and any change to first-touch CIVIC feedback-only pages remaining prohibited?

**Owner decision line:**

Owner decision (Aubert Nungisa): `ACCEPT_C1_AS_SCOPED`

**Owner name:** Aubert Nungisa  
**Decision date:** 2026-12-24  
**Conditions or refusal reasons:** Scoped C1 development authorization only, under CCS-UDP-01. Protected-shell development is granted. Private fictional demonstration is not yet a release or demo admission. Product release is not granted. `runtimeAuthorization.authorized` remains `false`. `CIVIC_PRODUCT_GO_LIVE` remains `NO_GO`. SAGE external launch remains `NO_GO`. C5 and C6 remain separate grants. C4 acceptance remains an owner decision.

A separate recorded grant is in `CIVIC_C1_OWNER_GRANT_2026-12-24.md`. A separate owner-authorized doctrine-contract amendment is still required before machine enforcement can admit `apps/civic` product-shell work. This packet cannot supply that machine amendment, and a boolean flip of `runtimeAuthorization.authorized` is not a safe substitute.

---

## 13. Recording attestation

This packet was updated on 2026-12-24 from `anungisa/nzila-os` `main` at `30a11767d8b8c61f191faeb8429724884b77faa4` to record the owner grant.

- Doctrine contract unchanged.
- `runtimeAuthorization.authorized` left `false`.
- `apps/civic` runtime and `apps/civic/src/kernel.ts` unchanged.
- `apps/union-eyes` unchanged.
- No commit, push, deploy, Azure, or DNS change.
- No CIVIC proof commands run.
- C1 granted as scoped development authorization only.
