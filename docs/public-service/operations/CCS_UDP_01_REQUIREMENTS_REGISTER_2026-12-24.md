# CCS-UDP-01 — Canonical requirements and qualification register

**Record:** CCS-UDP-01-REQ-2026-12-24  
**Programme:** CCS-UDP-01 — CIVIC / CLEAR / SAGE Unified Development Programme  
**Worktree:** `C:\APPS\nzila-os.worktrees\civic-ccs-phase0`  
**Canonical baseline:** `https://github.com/anungisa/nzila-os` `main`  
**Verified HEAD:** `30a11767d8b8c61f191faeb8429724884b77faa4`  
**Inventory date:** 2026-12-24  
**Register status:** `FROZEN_INITIAL_REGISTER`  
**This document is the one canonical requirements register for CCS-UDP-01.** Companion records in the same directory: `CCS_UDP_01_TRACEABILITY_MATRIX_2026-12-24.md`, `CCS_UDP_01_PROGRAMME_STATUS_2026-12-24.md`, and `CCS_UDP_01_COMPLETENESS_CHALLENGE_2026-12-24.md`. Do not create competing trackers. A freeze of this initial register does not mean implementation is done.

This register is documentation only. It does not implement product runtime, flip doctrine, deploy, admit real institutional data, or authorize public launch.

---

## 1. Authority, isolation, and evidence rules

### 1.1 Governing sources read for this register

| Source | Role |
|---|---|
| `docs/public-service/operations/CIVIC_CLEAR_SAGE_CEILING_FREEZE_2026-11-23.md` | D01–D34, C01–C08, C0–C6, personas, R/D/T, kernel freeze |
| `docs/public-service/operations/CIVIC_CLEAR_SAGE_PARALLEL_DELIVERY_ROADMAP_2026-11-23.md` | K1–K8, lanes A–H, R1–R4 / D1–D4 / T1–T3, X01–X08, M0–M6 |
| `docs/public-service/operations/CIVIC_CLEAR_SAGE_ADVERSARIAL_ACCEPTANCE_2026-11-23.md` | A01–A14, E01–E12, T01–T10, O01–O12, P01 / S01 / R01, fourth journey |
| `docs/public-service/operations/CIVIC_CLEAR_SAGE_PHASE0_BASELINE_2026-12-24.md` | Current SHA, SAGE inventory, historical G/B, C1 still machine-closed at Phase 0 |
| `docs/public-service/operations/OCI_CIVIC_DESIGN_INPUT_REGISTER_2026-12-24.md` | OCI invariant groups; PRs #6–#25 design input only |
| `docs/public-service/operations/CIVIC_C1_AUTHORIZATION_PACKET_DRAFT_2026-12-24.md` | C1 packet; owner grant `ACCEPT_C1_AS_SCOPED` recorded 2026-12-24 |
| `docs/public-service/operations/CIVIC_C1_OWNER_GRANT_2026-12-24.md` | Recorded C1 development grant |
| `docs/public-service/operations/CIVIC_C1_DOCTRINE_AMENDMENT_PROPOSAL_2026-12-24.md` | Proposal only; machine contract cannot yet express scoped C1 |
| `docs/oci/OCI_METHOD.md` | Canonical method v1.1, five phases, OCRA, human adoption |
| `docs/CIVIC_OCI_ALIGNMENT.md` | CIVIC/CLEAR framing; no new score/band/ranking |
| `docs/public-service/clear-method-canonical.md` | Five pillars, four confidence levels, four risk tiers |
| `docs/public-service/operations/proof-runs/005-sage-operational-launch-evidence/07-gate-reassessment.md` | Historical G1–G15 and B-001–B-005 |
| `governance/foundations/civic-oci-doctrine.contract.json` | Machine authority; `runtimeAuthorization.authorized = false` |
| `docs/oci/CANON.md`, `docs/oci/oci-product-ladder.md`, `docs/oci/OCI_DELIVERY_MODEL.md` | Cited canonical method, price, and delivery authority |
| `docs/public-service/sage-workspace-canonical.md` | SAGE purpose and restrictions; historical future-only prose is not implementation inventory |
| `docs/public-service/operations/three-reality-hardening-report.md` | Professional-services journey SYN-PS-001 |

`C:\APPS\nzila-os` was not used and was not modified.

### 1.2 Owner grants recorded for this programme

| Grant | Date | Scope | Not granted |
|---|---|---|---|
| C0 design | 2026-11-23 | D01–D34 and R/D/T ceiling accepted | Runtime, production, real data |
| C1 `ACCEPT_C1_AS_SCOPED` | 2026-12-24 | Bounded development only: fictional/synthetic data; dedicated SAGE staging; fictional demonstration operators; additive `packages/sage-core`; `apps/platform-admin` SAGE surfaces; `apps/civic` product shell after grant and separate from frozen kernel | C4, C5, C6; private fictional demonstration admission; product release; public launch; real institutional data |

C4, C5, and C6 are not granted. Public launch remains `NO_GO`. SAGE external launch remains `NO_GO`. `CIVIC_PRODUCT_GO_LIVE = NO_GO`.

Machine doctrine at the time of this register: `runtimeAuthorization.authorized` remains `false`. The sibling authorization worker recorded the C1 grant and a doctrine-amendment proposal. The proposal is not an implemented machine change. This register does not change doctrine.

### 1.3 Evidence states (use exactly)

`DESIGNED` · `IMPLEMENTED` · `LOCAL_PROVEN` · `DEPLOYED_PROVEN` · `CLIENT_ACCEPTED` · `RELEASE_AUTHORIZED`

These states are not synonyms. Historical synthetic proof and historical SAGE proof-run 005 records are not promoted to deployed truth.

Work-progress labels used in this register, distinct from evidence states: `NOT_STARTED`, `OWNER_ACCEPTED`, `HISTORICAL_RECORD_ONLY`, `OPEN_CONFLICT`, `UNMAPPED`.

Except where a later row records otherwise, CCS-UDP-01 requirements in this register remain `DESIGNED` or `NOT_STARTED`. C05/X05 actor-classification pass-through and K1–K8 plus CLEAR method objects in additive `packages/sage-core` modules are `LOCAL_PROVEN` locally after local tests. SAGE operator/admin surfaces in `apps/platform-admin` now expose K1–K8 through fail-closed API routes and an institutional contracts page, including acting/succession/revoke mandates, missing/conflict source journeys and custody transfer, claim challenge/unresolved, decision decline/defer/challenge, distinct fictional drafter registration for A07 without a second login, accountability commitment/spend/measures/deliverable/closeout, CLEAR pillar findings, escalate, package elements, and finalize, configuration revert, and consent withdrawal; that product-surface wiring is `LOCAL_PROVEN` only for the local route/service tests that passed. Browser exercise of the institutional page was blocked locally by missing `DATABASE_URL` and `AUTH_SECRET`. Migration `0050_sage_ccs_udp_01_institutional_contracts.sql` is source-only and unapplied. No requirement is `DEPLOYED_PROVEN`, `CLIENT_ACCEPTED`, or `RELEASE_AUTHORIZED`. Existing SAGE source on `main` is prior inventory, not CCS-UDP-01 qualification evidence. K1–K3 local proof is not R-gate PASS, C3, or deployed proof. K4–K5 and CLEAR local proof is not T-gate PASS, C3, or deployed proof. K6–K8 local proof is not D-gate PASS, C3, or deployed proof. K8 SAGE-side method-contract parity is local; UE-executed scoring-fixture parity is not claimed.

### 1.4 Hard isolation (unchanged)

- No edits to `apps/union-eyes`
- No edits to `apps/civic/src/kernel.ts`
- No doctrine-contract edits by this register
- No merge or checkout of OCI PRs #6–#25
- No real institutional data
- First-touch CIVIC surfaces remain feedback-only
- Frozen synthetic kernel remains locked

### 1.5 Implementation-owner key

| Owner key | Meaning |
|---|---|
| `OWNER` | Aubert Nungisa, founder approval authority |
| `INT` | Single CCS-UDP-01 integration owner for shared schema, identity, audit, and method API |
| `LANE-A` | Platform SAGE truth |
| `LANE-B` | Institutional authority and provenance |
| `LANE-C` | CLEAR method and executive accountability |
| `LANE-D` | CIVIC product UX |
| `LANE-E` | Configuration, integration, portability |
| `LANE-F` | Deployed operations and release confidence |
| `LANE-G` | Commercial and fictional demonstration |
| `LANE-H` | Independent integration and acceptance |
| `OCI-STEWARD` | Canonical OCI method / price / OCRA owner; CCS-UDP-01 consumes, does not rewrite |

### 1.6 Identifier namespaces

Source IDs are preserved. Created IDs are listed in the completeness challenge and are grounded in named source clauses.

| Namespace | Source IDs | Created IDs |
|---|---|---|
| Design decisions | D01–D34 | — |
| Constitutional conflicts | C01–C08 | — |
| Institutional contracts | K1–K8 | — |
| Adversarial scenarios | A01–A14, E01–E12, T01–T10, O01–O12 | — |
| Historical SAGE gates | G1–G15 | — |
| Historical SAGE blockers | B-001–B-005 | — |
| Acceptance stages | C0–C6 | — |
| Realities | R, D, T | REALITY-R, REALITY-D, REALITY-T (aliases of source R/D/T) |
| Roadmap reality proofs | R1–R4, D1–D4, T1–T3 | — |
| Personas | D10 names | PERSONA-01–PERSONA-19 |
| Journeys | P01, S01, R01 | JRN-P01, JRN-S01, JRN-R01, JRN-PS01 |
| OCI invariants | Phase 0 group names | OCI-MB, OCI-DL, OCI-CR, OCI-SU, OCI-WF, OCI-TR, OCI-EI |
| Lifecycle / commercial / a11y / bilingual / exit / ops | D04, D23, D25, D27, D32, ladder | LIFE-*, COM-*, A11Y-*, BIL-*, EXIT-*, OPS-* |
| Cross-cutting | D14, D18, D29, D30, C01 | XC-* |
| Reconciliation ledger | X01–X08 | — |
| Work packages | L0–L7 | — |
| Delivery lanes | Roadmap lanes A–H | LANE-A–LANE-H exit obligations |
| Milestones | M0–M6 | — |
| Clause-coverage aliases | Ceiling §4–§6; adversarial §2, §7, §8 | CLAUSE-* |
| CLEAR method clauses | `clear-method-canonical.md` | CLEAR-* |
| OCI method / delivery / ladder clauses | `OCI_METHOD.md`, `OCI_DELIVERY_MODEL.md`, `oci-product-ladder.md` | OCI-PH-*, OCI-KILL-*, OCI-BOUND-*, DELIV-*, LADDER-* |
| C1 machine / data boundary | C1 grant; doctrine amendment proposal | XC-MACHINE, XC-DATA |

Conflict IDs `C01`–`C08` are distinct from acceptance stages `C0`–`C6`.

---

## 2. Coverage counts (source vs register)

| Family | Expected | Found in source | In this register | Discrepancy |
|---|---|---|---|---|
| Design decisions D01–D34 | 34 | 34 | 34 | none |
| Constitutional conflicts C01–C08 | 8 | 8 | 8 | none |
| Institutional contracts K1–K8 | 8 | 8 | 8 | none; K8 present in roadmap §3 and absent from the earlier phased-plan K list, restored here |
| Adversarial A | 14 | 14 (A01–A14) | 14 | none |
| Adversarial E | 12 | 12 (E01–E12) | 12 | none |
| Adversarial T | 10 | 10 (T01–T10) | 10 | none |
| Adversarial O | 12 | 12 (O01–O12) | 12 | none |
| Adversarial total | 48 | 48 | 48 | none |
| SAGE gates G1–G15 | 15 | 15 | 15 | none |
| SAGE blockers B-001–B-005 | 5 | 5 | 5 | none |
| Persona categories | 19 (owner correction) | 19 named in D10 | 19 | none; OCI delivery-model “institutional witness” is recorded as adjacent, not added as PERSONA-20 |
| Compulsory journeys | 4 | 3 named P01/S01/R01 plus fourth professional-services journey | 4 | none |
| Realities R, D, T | 3 | 3 | 3 | none |
| Acceptance stages C0–C6 | 7 | 7 | 7 | none |
| OCI invariant groups | 7 | 7 | 7 | none |
| Work packages L0–L7 | 8 | 8 | 8 | none after independent challenge closure |
| Delivery lanes A–H | 8 | 8 | 8 | none after independent challenge closure |
| Milestones M0–M6 | 7 | 7 | 7 | none |

---

## 3. Acceptance-stage mapping, including C2

| Stage | Canonical meaning (ceiling §11) | CCS-UDP-01 phase mapping | Current stage disposition |
|---|---|---|---|
| C0 | Design accepted; D01–D34 and R/D/T baseline | Phase 0 complete | `OWNER_ACCEPTED` 2026-11-23; evidence `DESIGNED` |
| C1 | Owner-authorized bounded implementation; environment/data/personas named | Phase 1 | Owner `ACCEPT_C1_AS_SCOPED` 2026-12-24 for development only. Machine doctrine still `authorized = false`. Doctrine amendment proposed, not implemented. Not demo admission. Not release. |
| C2 | Core: live SAGE staging, migration, auth, evidence and audit refuse invalid access and admit legitimate flows | **Explicit C2 disposition:** C2 is the Phase 2 SAGE platform-truth exit, with Phase 7 supplying the deployed staging/data-plane prerequisite (B-005) that C2 requires. C2 is not C3 product acceptance and not C4 operations acceptance. Phase 2 may proceed as bounded development under the C1 grant; C2 itself is not accepted. | `NOT_STARTED`. Historical B-005 remains open. Live SAGE staging unverified. |
| C3 | Product: R, D, and T each PASS with executable honest negative proof; canonical OCI/CLEAR unchanged | Phase 3–6 implement; Phase 8 executes integrated fictional acceptance | `NOT_STARTED` |
| C4 | Operations: no critical SAGE security/incident/backup/records gates unproven; deployed manual EN/FR/accessibility accepted | Phase 7 operations plus Phase 9 production-equivalent qualification. Programme target is C4 production-equivalent acceptance without implying institutional deployment. | `NOT_STARTED`. C4 not granted. |
| C5 | Client: institution-specific mandate and data protections, signed scope, real-actor UAT, supportable exit | Phase 10; separate grant | `NOT_STARTED`. Separate grant required. |
| C6 | Release: named owner GO on exact tenant, revision, and capability | Phase 11; separate grant | `NOT_STARTED`. Separate grant required. Public launch `NO_GO`. |

C1 grants development of the protected product shell under synthetic/fictional bounds. Private fictional demonstration and product release remain later gates.

Machine doctrine now expresses that grant as scoped `c1ProductShell`. `runtimeAuthorization.authorized` remains `false`. Named `apps/civic/product-shell` development is machine-permitted under C1 bounds. Unnamed `apps/civic` runtime remains fail-closed. The frozen kernel stays locked. Public runtime stays `NO_GO`. XC-MACHINE records that machine permission.

---

## 4. Frozen design decisions D01–D34

All 34 rows are `DESIGNED` from the 2026-11-23 owner-accepted ceiling. Implementation is `NOT_STARTED` for CCS-UDP-01.

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| D01 | Ceiling §3 D01 | INT | CIVIC entry, CLEAR method, SAGE workspace, OCI method boundary | K8 | One offering: CIVIC experience, CLEAR evidence method, SAGE workspace, OCI canonical method; no duplicate branded assessment engines | Architecture inventory and route/method map showing no second assessment engine | DESIGNED |
| D02 | Ceiling §3 D02 | LANE-G / LANE-B | Buyer, sponsor, facilitator, practitioner roles | D08, D09, PERSONA-01 | Executive sponsor or authorized contracting unit is buyer/ratifier; facilitator and practitioner cannot substitute institutional authority | Negative proof that facilitator/practitioner cannot ratify | DESIGNED |
| D03 | Ceiling §3 D03 | LANE-E | Versioned institution profiles | K6 | Canadian departments, agencies, crowns, regulators, municipalities, associations, analogous public-serving institutions via profiles; high-risk domain extensions excluded until separately qualified | Two or more profile fixtures; exclusion list for high-risk domains | LOCAL_PROVEN locally for two fictional K6 profiles (civic services office and regulator) and the high-risk exclusion list in `institution-configuration.ts`. Not D-gate PASS, not C3, not deployed. |
| D04 | Ceiling §3 D04 | LANE-C / LANE-B | Journey state machine | K8, OCI five phases | Discover/qualify → sponsor and consent → versioned context → question/scope → sources/evidence → interpretations → human review → adoption/decline/deferral → intervention/measurement → decision/learning/exit; phase events align to OCI’s five existing phases; no second assessment clock | Journey trace showing every named step, OCI phase alignment, and no second clock | DESIGNED |
| D05 | Ceiling §3 D05; `docs/oci/oci-product-ladder.md` | LANE-G / OCI-STEWARD | Commercial surfaces | C04, COM-* | Existing OCI ladder and sole canonical price owner govern; no silent independent CIVIC/SAGE SKU or per-seat rate; product activation maps to OCI Infrastructure, with previous phases represented without duplicate charging | Quote/activation path reads canonical ladder only; prior-phase representation without duplicate charge | DESIGNED |
| D06 | Ceiling §3 D06; C01 | OWNER / LANE-D | First-touch vs product demonstration | C01, XC-FIRSTTOUCH | Moving from research to synthetic demo and buyer-facing product requires explicit separate positioning/authorization amendment; live availability not implied | Recorded amendment distinct from C1 development grant; first-touch remains feedback-only | DESIGNED |
| D07 | Ceiling §3 D07 | LANE-B / LANE-A | Tenant hierarchy | K1, O01 | Contracting institution is isolation root; subunits scoped inside root; cross-institution access separately approved and revocable | Cross-tenant deny and scoped-subunit allow proofs | DESIGNED |
| D08 | Ceiling §3 D08 | LANE-A / LANE-B | Identity and authorization | C05, K1 | Authentication, tenant membership, workspace role, institutional function, delegated mandate, evidence grant, and export authorization remain distinct | Matrix proving each control independently fail-closed | DESIGNED |
| D09 | Ceiling §3 D09 | LANE-B | Mandate instrument | K1, OCI-MB | Consequential actions require an institutionally attested authority instrument binding role/position, actor, organization, eligible action/resource, effective/expiry dates, revocation and review trail; authentication cannot substitute | R1 deny for admin-without-mandate; instrument-field proof | DESIGNED |
| D10 | Ceiling §3 D10 | LANE-D / LANE-H | Persona model | PERSONA-01–19 | All 19 named persona categories, including multi-capacity and conflicts | Persona-action matrix covering authorized, unauthorized, wrong-tenant, revoked, system, restricted-evidence | DESIGNED |
| D11 | Ceiling §3 D11 | LANE-B / LANE-A | Privilege separation | K4 | Review, adopt/ratify, export, erase, admin, and support privileges distinct; review independence and customer-owned decisions enforced even if Nzila is founder-operated | Separation-of-duties negative tests | DESIGNED |
| D12 | Ceiling §3 D12 | LANE-B / LANE-E | Source of truth | K2 | Institution retains legal/policy/business-system authority; source references before copies; imported records carry owner, locator, permission, retention, version/freshness, origin, custody | Source-register proof; no silent copy as authority | DESIGNED |
| D13 | Ceiling §3 D13 | LANE-B | Evidence classes | K2, K3, OCI-EI | Authoritative source reference, institution-attested record, derived material, interpretation, reviewer finding/draft, adopted human decision are separate types with irreversible provenance; no caller self-attestation | E01 and type-separation tests | DESIGNED |
| D14 | Ceiling §3 D14; `clear-method-canonical.md` | LANE-C | CLEAR pillars, confidence, tiers | K8, XC-NOSCORE, CLEAR-* | Preserve Continuity, Legitimacy, Evidence, Accountability, Readiness; existing confidence rubric and four sensitivity tiers; tier determines minimum proof and review routing; never add scores or rankings | Canon validator rejects independent CLEAR score/band/ranking; tier routing and minimum-package proof | LOCAL_PROVEN locally in additive `packages/sage-core` CLEAR method objects (`clear-method.ts`) and K8 CanonicalMethod (`canonical-method.ts`). Five pillars, four confidence levels, seven rubric dimensions, four tiers, minimum-package checks, review routing, E11 escalation deny, and E12/XC-NOSCORE score rejection covered by `clear-method.test.ts` and `canonical-method.test.ts`. Not T-gate PASS, not C3, not deployed. |
| D15 | Ceiling §3 D15 | LANE-B / LANE-C | Disagreement | K3, E03, E06 | Conflicting sources, dissent, rebuttal, open questions, supersession, and recorded disposition coexist; software cannot silently collapse dissent or infer consensus | Contestability proof with immutable history | DESIGNED |
| D16 | Ceiling §3 D16 | LANE-C | Accountability chain | K5 | First-class chain: mandate → objective/question → proposed options/intervention → approval/instrument → resources/commitments → deliverables/execution → expected/observed measures → variance/uncertainty → accountable decision → follow-up and memory | T1 executable chain covering every named link | LOCAL_PROVEN locally in additive `packages/sage-core` AccountabilityChain. PS01 executable chain covers mandate, intervention, commitment, deliverable, expected/observed measure, variance, interpretations, review due, and next decision owner (`accountability-chain.test.ts`, `accountability-journeys.test.ts`). Not T-gate PASS, not C3, not deployed. |
| D17 | Ceiling §3 D17 | LANE-C | Observations and variance | K5, T02, T03 | Source-bound observed measures and deterministic variance only where meaningful; observed change distinct from causal attribution; absent observations displayed | T02 variance without causation; T03 missing spend | LOCAL_PROVEN locally. T02 +4 days / 40% variance without causal claim and T03 missing spend covered by `accountability-chain.test.ts` and P01/PS01 fixtures. Not T-gate PASS, not C3, not deployed. |
| D18 | Ceiling §3 D18 | LANE-C | Human adoption | K4, XC-HUMAN | Facilitator drafts; institution adopts, declines, defers, or challenges with known authority and version; drafts/AI synthesis never authoritative institutional findings | R4 / T3 human-only adoption proof | LOCAL_PROVEN locally in additive `packages/sage-core` DecisionAndAdoption. Facilitator/AI drafts remain non-authoritative; adoption requires K1 human mandate; adopted/declined/disputed/superseded remain distinct (`decision-adoption.test.ts`). Not R-gate PASS, not T-gate PASS, not C3, not deployed. |
| D19 | Ceiling §3 D19; doctrine `aiBoundary` | LANE-C / LANE-A | AI assistance | E09, E10 | Assist only with authorized classification, drafting and evidence synthesis; authorization-before-context, evidence-linked outputs, consent/config controls, logging, human review and deterministic fallback; no AI outcomes, enforcement, HR/personnel judgments or self-attestation | AI deny/fallback, logging, and restricted-evidence filter proofs | DESIGNED |
| D20 | Ceiling §3 D20 | LANE-A / LANE-B | Confidentiality | A12, O01 | Default deny; special material segmented by purpose and grant, including legal privilege, personnel, labour matters, complaints, protected disclosures and adjudication-related records; explicit refusal pathways and exclusion evidence | Restricted-material quarantine proofs for each named class | DESIGNED |
| D21 | Ceiling §3 D21 | LANE-E | Configurable core | K6, D1 | One kernel; versioned profile, risk rules, document obligations, approvals, function mappings, policy overlays, retention, adapters; no customer-specific code branch | Two institution families on unchanged core | LOCAL_PROVEN locally. Civic services office and regulator profiles run on `SageInstitutionConfigurationService` with different risk/retention and no customer-specific kernel. Not D-gate PASS, not C3, not deployed. |
| D22 | Ceiling §3 D22 | LANE-D | Client UX | PERSONA-*, BIL-*, A11Y-* | Lean navigation: Questions, Evidence, Reviews, Decisions, Continuity, Reports, Settings; distinct landing pages by persona; minimal copy; mobile-native interaction; powerful desktop review; honest available/pending states | First-time operator journey on desktop and phone | DESIGNED |
| D23 | Ceiling §3 D23 | LANE-D / LANE-F | Bilingual and accessibility | BIL-01, A11Y-01, G11, O07, O08 | All client journeys and output templates en-CA/fr-CA; WCAG 2.2 AA design goal with real manual keyboard/screen-reader proof; culturally neutral institutional language | Deployed EN/FR plus named-human a11y proof | DESIGNED |
| D24 | Ceiling §3 D24 | LANE-E | Integrations | K2, O09 | Read/reference/link first; controlled ingestion when needed; initial M365/SharePoint reference path and manual registers; GCdocs, ITSM, HRIS, finance and sector records use validated adapter contracts when actual buyer needs justify them | Reference-without-copy proof; stale-grant deny; later adapters only under validated contracts | DESIGNED |
| D25 | Ceiling §3 D25 | LANE-A / LANE-E | Records lifecycle | K7, EXIT-01, O03, O04 | Access/consent, legal holds, archives, retention, immutable exports, controlled recipient delivery, destruction, backup/restore non-resurrection, customer-readable departure package | Records lifecycle and non-resurrection proofs | DESIGNED |
| D26 | Ceiling §3 D26 | LANE-A / LANE-F | Security | O01, G2 | Tenant/workspace/document/evidence/AI/export/job boundaries; idempotent audited writes; RLS under non-owner DB principal; negative cross-tenant and invalid-role proof; secret/key rotation | Deployed RLS non-owner negative proofs | DESIGNED |
| D27 | Ceiling §3 D27 | LANE-F | Operational | G11–G13, B-001–B-005, OPS-* | Dedicated deployed staging, canonical migrations, log correlation, PII scrubbing, human-received alerts, incident drill, tested restore, reliability, service support; local unit tests alone cannot clear gates | Deployed operational receipts | DESIGNED |
| D28 | Ceiling §3 D28 | LANE-E | Tenant autonomy | K7, EXIT-01 | Tenant can correct source references, change steward, revoke grants, move successor authority, extract adopted records, and end service without vendor dependency | Exit and succession proofs without vendor lock | DESIGNED |
| D29 | Ceiling §3 D29 | INT / LANE-A / LANE-D | Platform topology | XC-UE, doctrine contract | CIVIC may consume authorized versioned SAGE services; platform-admin SAGE remains operator/admin surface; never hide CIVIC runtime in UE or route aliases to evade machine contract | Topology inventory; no UE-hosted CIVIC runtime | DESIGNED |
| D30 | Ceiling §3 D30 | INT | UE relationship | C03, XC-UE, K8 | Shared Nzila OS infrastructure and OCI method APIs reusable; UE and CIVIC independent environment, backlog, data, release, acceptance, recovery; UE OCI implementation neutralized via tested parity before product reuse, not forked | Parity harness; no UE runtime import | LOCAL_PROVEN locally for SAGE-side K8 method contract and UE isolation (no UE write, no UE runtime import). UE-executed scoring-fixture parity harness remains unproven. C03 remains OPEN_CONFLICT. |
| D31 | Ceiling §3 D31 | OCI-STEWARD / LANE-G | Future network | P5 gate | OCI P5 prohibited for sale until canonical conditions hold; cross-institution intelligence requires opt-in, threshold, non-ranking, independent evidence | P5 remains unsold; no ranking | DESIGNED |
| D32 | Ceiling §3 D32 | LANE-G | Commercial delivery | COM-*, C5 | Sponsor discovery, written scoping, consent, reference demonstration, controlled pilot, UAT, acceptance, support/SLA, evidence handover, renewal/exit explicit; prospect interest is not authorization to use records | Commercial stage receipts; no data use from interest alone | DESIGNED |
| D33 | Ceiling §3 D33 | OWNER / LANE-H | Release contracts | C3–C6 | Synthetic demo, client pilot, and general production each have separate GO contracts with bound artifact/environment/tenant/persona evidence; no critical bypass | Distinct GO records; no bypass | DESIGNED |
| D34 | Ceiling §3 D34 | OWNER | Change control | C0 | After founder approval, product additions become versioned change proposals; external feedback is evidence after working-tool presentation, not automatic core-method rewrite | Change-proposal log; method amendments only via OCI steward process | DESIGNED |

---

## 5. Constitutional conflicts C01–C08

These remain open reconciliation obligations. Recording them here does not close them.

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| C01 | Ceiling §9 C01; adversarial §2 | OWNER | First-touch CIVIC vs product software | D06, XC-FIRSTTOUCH, STAGE C1 | Separate method-preserving authorization/positioning amendment before tool presentation and buyer-facing CIVIC software; first-touch stays feedback-only | Amendment distinct from development grant; first-touch pages unchanged | OPEN_CONFLICT / DESIGNED |
| C02 | Ceiling §9 C02; Phase 0 §6.3 | INT | SAGE documentation vs source | X01 | Documentation distinguishes historically planned state from current code, deployment, and permission; do not reset proven SAGE code | Source-to-reality index updated without silent doctrine mutation | OPEN_CONFLICT / DESIGNED |
| C03 | Ceiling §9 C03 | INT / OCI-STEWARD | OCI method code in UE vs independent CIVIC commercial work | D30, K8, X03 | Single neutral interface contract plus parity harness before shared-code extraction; UE customer-authority rules not imported as public-institution authority | Parity fixtures; no UE source change in Step 1 without isolated approval | OPEN_CONFLICT / DESIGNED |
| C04 | Ceiling §9 C04 | OWNER / OCI-STEWARD | OCI price scope driver | D05, COM-* | Public-institution equivalent scope dimensions decided only in sole canonical price table; no new price or scope-driver amendment without owner decision | Canonical ladder unchanged unless owner amends it | OPEN_CONFLICT / DESIGNED |
| C05 | Ceiling §9 C05; Phase 0 §6.1 | LANE-A | Runtime role checks vs client-facing authorization | D08, X05 | Actor-classification fixed; institutional mandate proven separate from platform membership/role | All SAGE pages/routes carry trusted actor classification; invalid actor fails closed | OPEN_CONFLICT remains for institutional-mandate separation. Actor-classification pass-through `LOCAL_PROVEN` locally; C05 is not fully closed. |
| C06 | Ceiling §9 C06 | LANE-B | SAGE evidence references | K2, K3 | Attestation and conflict artifacts defined; visibility gating is not source-authority proof; no AI self-certification | K2/K3 proofs on conflicting and unattested sources | OPEN_CONFLICT / DESIGNED |
| C07 | Ceiling §9 C07 | LANE-F | Historic launch proof vs live deployment | G1–G15, B-005, X07 | Re-check migrations, telemetry, restore, accessibility, and client experience; historic proof is not live state | Fresh deployed verification receipts | OPEN_CONFLICT / DESIGNED |
| C08 | Ceiling §9 C08 | INT | Historic manual kit/blueprint vs operational evidence | X01, X08 | Update source-to-reality index; do not amend doctrine ad hoc | Index distinguishes kit, source, deployment, permission | OPEN_CONFLICT / DESIGNED |

Roadmap reconciliation ledger X01–X08 maps onto C01–C08 and related engineering actions:

| ID | Canonical source | Maps to | Acceptance condition | Current disposition |
|---|---|---|---|---|
| X01 | Roadmap §9 | C02, C08 | SAGE future-only prose aligned to historical design vs actual implementation without silent doctrine mutation | NOT_STARTED |
| X02 | Roadmap §9 | C01, C1 | Owner-approved CIVIC runtime transition recorded separately from first-touch embargo and from synthetic demo scope | OWNER_ACCEPTED as C1 development grant; positioning amendment still required for buyer-facing presentation |
| X03 | Roadmap §9 | C03, K8 | Shared OCI method parity/extraction boundary confirmed vs UE Step 1 | NOT_STARTED |
| X04 | Roadmap §9 | C04, D05 | Institutional scope driver reviewed against canonical OCI quote authority | NOT_STARTED |
| X05 | Roadmap §9 | C05 | Actor classification passed from SAGE pages/services | LOCAL_PROVEN locally. SAGE pages now forward `getPageOrgContext` including `authenticationType`. Missing/unknown classification still fail-closes. Not deployed. |
| X06 | Roadmap §9 | D03, K6, JRN-* | First institution family and minimum dataset frozen as configurable fictional profile | LOCAL_PROVEN locally as fictional K6 civic-services and regulator profiles. Not product-journey acceptance. |
| X07 | Roadmap §9 | C07, B-005 | Historical SAGE staging/migrations/ops state proved afresh | NOT_STARTED |
| X08 | Roadmap §9 | C08, evidence states | Identity, status, and evidence labels frozen in CI/source assertions | NOT_STARTED |

---

## 6. Institutional contracts K1–K8

Roadmap §3 states these are design schemas, not claims that the fields already exist.

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| K1 | Roadmap §3 Contract K1 | LANE-B | InstitutionalAuthority | D09, OCI-MB, A01–A04 | Design schema fields: `institutionId`, `mandateInstrumentRef`, `instrumentVersion`, `institutionPositionId`, `principalId`, `permittedActionSet`, `resourceScope`, `effectiveAt`, `expiresAt`, `revokedAt`, `issuer`, `issuerVerification`, `attestedAt`, `adoptionBasis`. Service denies invalid/missing mandate for consequential action, independent of app role. No tenant admin may mint authority without customer-valid instrument and issuer verification | R1 plus A01–A04, A07; field-presence contract | LOCAL_PROVEN locally in additive `packages/sage-core` InstitutionalAuthority and on SAGE operator surfaces (`/sage/[workspaceId]/institutional`, `/api/sage/workspaces/[workspaceId]/institutional/mandates`). Local route tests cover same-org authorized mandate allow, missing-mandate deny, missing classification deny, and cross-org 404. Field-presence, admin/platform/auth non-substitution, commit-time expiry/revocation, acting/succession, legal-hold rewrite/destroy deny, and fictional P01/S01/R01/PS01 fixtures covered by `institutional-authority.test.ts` and `institutional-journeys.test.ts`. Acting/succession/revoke operator actions are exposed on `/api/sage/workspaces/[workspaceId]/institutional/mandates/acting`, `/succession`, and `/revoke` and on the institutional page. Local route tests cover acting allow with a delegate mandate, acting deny without delegate, succession allow for a distinct successor, same-principal succession deny, revoke allow with `grant_authority`, revoke deny without that mandate, and later consequential deny after revoke. `mintMandate` and `evaluateHistoricalMandate` are now exposed on `/mandates/mint` and `/mandates/historical` and on the institutional page. Local route tests cover mint allow with `grant_authority`, mint deny without that mandate, historical validity at a past instant, later expiry without rewriting the recorded instrument, and unknown-mandate 404. Remaining unexposed K1 public methods: `commitConsequentialAction`, `destroyMandate`, `rewriteMandateInstrument`, `auditTrail`, `committedWriteCount`, `getMandate`, `getActor`. Browser UI was not exercised. Not R-gate PASS, not C3, not deployed. |
| K2 | Roadmap §3 Contract K2 | LANE-B | SourceAttestation | D12, D13, C06 | Design schema fields: `sourceId`, `sourceLocator`, `systemOfRecord`, `sourceOwner`, `authorityClass`, `authorityInstrumentRef`, `sourceVersion`, `contentDigest` where copy made, `occurredAt`, `capturedAt`, `accessBasis`, `sensitivity`, `availabilityStatus`, `custodyTrail`. Separate user-provided labels from independently attested properties. No location or timestamp becomes proof merely by being in input JSON | R2, E01, E02; field-presence contract | LOCAL_PROVEN locally in additive `packages/sage-core` SourceAttestation. Field-presence, caller-label non-attestation, hash pin, mismatch quarantine, missing-not-invented, conflict coexistence, restricted-material quarantine, and legal-hold deny covered by `source-attestation.test.ts` and journey fixtures. SAGE operator source register/attest/missing/custody routes and the institutional page are present. Missing sources stay missing and cannot be attested. Conflicting statements remain open (`collapsed: false`). Custody transfer requires a `transfer_custody` mandate and records the successor owner on the custody trail. Local route tests cover missing-source record, attest-missing deny, conflict coexistence, custody-transfer allow, and custody-transfer deny without mandate. `source-attestation.test.ts` covers library custody transfer allow/deny. `verifyPin` is now exposed on `/sources/pin` and on the institutional page. Local route tests cover matching pin allow, mismatch marked uncertain, and missing-source deny. Remaining unexposed K2 public methods: `lookup`, `destroy`, `rewriteStatement`. Browser UI was not exercised. Not R-gate PASS, not C3, not deployed. |
| K3 | Roadmap §3 Contract K3 | LANE-B | InterpretiveChain | D15, C06 | Design schema fields: `questionId`, `claimId`, `sourceIds[]`, `derivedFrom[]`, `assertionKind`, `confidence`, `counterClaims[]`, `reviewerCommentary`, `disposition`, `humanReviewerId`, `decisionRecordId`, `supersededBy`, `uncertainty`. Allow unresolved contradictory claims to coexist without removing audit history | R3, E03, E06; field-presence contract | LOCAL_PROVEN locally in additive `packages/sage-core` InterpretiveChain. Field-presence, draft vs adopted, facilitator/AI non-authority, human mandate adoption, conflict/challenge/unresolved coexistence, lineage reconstruction, missing-source deny, no CLEAR score, and legal-hold deny covered by `interpretive-chain.test.ts` and journey fixtures. SAGE operator draft/adopt/challenge/unresolved claim routes and the institutional page are present. Local route tests cover challenge allow, unresolved allow, and challenge deny without a registered actor. Interpretive `supersede` is now exposed on `/claims/supersede` and on the institutional page. Local route tests cover supersession allow with an `adopt_interpretation` mandate. Remaining unexposed K3 public methods: `reconstructLineage`, `listOpenConflicts`, `destroy`, `rewriteStatement`. Browser UI was not exercised. Not R-gate PASS, not C3, not deployed. |
| K4 | Roadmap §3 Contract K4 | LANE-C | DecisionAndAdoption | D11, D18 | A decision is proposed, reviewed, adopted/declined/deferred/challenged/corrected, with named actor, effective mandate, approved document hash/version, references and immutable event log. Draft author is not approver; policy-driven separation-of-duties checked at transition time | R4, A07, T05 | LOCAL_PROVEN locally in additive `packages/sage-core` DecisionAndAdoption (`decision-adoption.ts`). Field-presence, document hash/version, facilitator/AI non-authority, K1 human mandate, A07 self-review deny, T05 rejection preservation, and distinct adopted/declined/disputed/superseded dispositions covered by `decision-adoption.test.ts` and P01/PS01 fixtures. SAGE operator draft/adopt/decline/defer/challenge decision routes and the institutional page are present. Local route tests cover decline/defer/challenge allow for a distinct mandated human and A07 self-decline deny. The operator can register a distinct unauthenticated fictional drafter and draft as that actor; adopt/decline remain bound to the signed-in session actor. Same-actor adopt of an own draft still fail-closes. Distinct-actor registration without `actorKind` is rejected and is not defaulted to human. A second signed-in human login was not faked. Decision `propose`, `review`, and `supersede` are now exposed on `/decisions/propose`, `/decisions/review`, and `/decisions/supersede` and on the institutional page. Local route tests cover propose/review allow, supersession allow after a later adopted successor, supersession deny when the successor is not adopted or declined, and propose deny without a registered actor. Remaining unexposed K4 public methods: `replaceDeclined`, `reconstructLineage`, `destroy`, `rewriteBody`. Browser UI was not exercised. Not R-gate PASS, not T-gate PASS, not C3, not deployed. |
| K5 | Roadmap §3 Contract K5 | LANE-C | AccountabilityChain | D16, D17 | Design schema fields: `institutionalObjectiveId`, `mandateRef`, `interventionId`, `authorizationRef`, `commitmentId`, `resourceRef`, `expectedMeasure`, `observedMeasureRef`, `measurementWindow`, `variance`, `interpretations[]`, `reviewDueAt`, `nextDecisionOwner`, `resolution`, `closeoutEvidence`. Reports distinguish expectation, observation, causal explanation and human ratification; do not infer causal impact | T1–T04, JRN-PS01; field-presence contract | LOCAL_PROVEN locally in additive `packages/sage-core` AccountabilityChain (`accountability-chain.ts`). Field-presence, T01–T04, T06 counts-only deny, T10 stale-evidence unresolved, missing spend, variance without causation, and fictional PS01/P01 fixtures covered by `accountability-chain.test.ts` and `accountability-journeys.test.ts`. Reuses K1–K4. SAGE operator open/list/commitment/spend/measure/deliverable/closeout routes and the institutional page are present. Local route tests cover commitment allow, missing spend without within-budget inference, missing observed measure, commitment deny without a registered actor, deliverable record, closeout allow with `ratify`, and closeout deny without `ratify`. `accountability-chain.test.ts` covers library deliverable and closeout. `attachInterpretation`, `markStaleEvidence`, `setReview`, and `executiveBrief` are now exposed on `/accountability/interpretation`, `/stale`, `/review`, and `/brief` and on the institutional page. Local route tests cover interpretation attach, stale missing-source unresolved, review set, incomplete-brief deny, and complete-brief allow with `briefAuthorizes: false` and no causal claim. Remaining unexposed K5 public methods: `rejectCountsOnlyBrief`, `evaluateP01Threshold`, `destroy`. Browser UI was not exercised. Not T-gate PASS, not C3, not deployed. |
| K6 | Roadmap §3 Contract K6 | LANE-E | InstitutionConfiguration | D21, A13 | Design schema fields: `institutionType`, `organizationBoundary`, `version`, `effectiveAt`, `riskProfile`, `officialLanguageRequirements`, `approvalRules`, `functionMappings`, `mandatoryEvidenceByTier`, `retentionRules`, `sourceAdapters`, `approvalActorId`, `validationReceipt`, `reversionVersion`. Protect constitutional invariants from config overrides | D1, A13; field-presence contract | LOCAL_PROVEN locally in additive `packages/sage-core` InstitutionConfiguration (`institution-configuration.ts`). Field-presence, two fictional profiles on one core, A13 tier-4 weaken deny, constitutional override deny, manual source register first, unauthorized copy deny, mandate-bound approval, version/revert, and legal-hold deny covered by `institution-configuration.test.ts`. SAGE operator configuration apply/view/revert routes and the institutional page are present. Local route tests cover revert to the prior version and deny when no prior version exists. Remaining unexposed K6 public methods: `preview`, `validate`, `assertUnchangedCore`, `destroy`. Browser UI was not exercised. Not D-gate PASS, not C3, not deployed. |
| K7 | Roadmap §3 Contract K7 | LANE-E | ExportAndExit | D25, D28, O03 | Signed manifest including `tenantId`, `workspaceId`, `contentVersion`, `sourceReferenceManifest`, `adoptionEvents`, `redactionManifest`, `recipientGrant`, `retentionHoldState`, `packageDigest`, `generatedAt`, `auditCorrelationId`; verify consent, access, legal hold and revocation immediately before materialization and access | O03, A14, EXIT-01; field-presence contract | LOCAL_PROVEN locally in additive `packages/sage-core` ExportAndExit (`export-and-exit.ts`). Field-presence, digest-signed manifest, O03 recheck before access, A14 withdrawal stop/hold/exit package, EXIT-01 vendor-independent readable package, admin-without-mandate deny, and cross-tenant deny covered by `export-and-exit.test.ts`. Reuses K1, K2, K4. SAGE operator consent/materialize/withdraw exit routes and the institutional page are present. Existing controlled-export/delivery/records pages are unchanged. Local route tests cover withdrawal allow after consent and deny without active consent. `grantRecipient`, `revokeGrant`, and `restrictSource` are now exposed on `/exit/grants`, `/exit/grants/revoke`, and `/exit/restrict` and on the institutional page. Local route tests cover grant allow, revoke allow, restrict allow, grant deny without a registered actor, unknown-grant 404, and cross-org 404. Remaining unexposed K7 public methods: `access`, `endService`. Browser UI was not exercised. Not D-gate PASS, not C3, not deployed. |
| K8 | Roadmap §3 Contract K8; owner correction 2026-12-24 | INT / OCI-STEWARD / LANE-C | CanonicalMethod | D01, D14, D23, D30, C03 | Declared OCI version, five phases, existing OCRA scoring ownership, exact CLEAR five pillars/tier rubric, canonical bilingual vocabulary, and verified hash/semantic parity against existing UE-executed method fixtures; no current UE source change during Step 1 without isolated integration approval | Method-version pin, OCRA ownership assertion, bilingual vocabulary parity, semantic parity fixtures; no UE write | LOCAL_PROVEN locally for the SAGE-side method contract in `canonical-method.ts` and the SAGE operator method view (`/api/sage/workspaces/[workspaceId]/institutional/method`, institutional page). OCI 1.1 pin, five phases, OCRA ownership, CLEAR vocabulary with no score, en-CA/fr-CA semantic authorization parity, and read-only comparison of the UE five-phase spine text. CLEAR score attempts on the operator CLEAR question, pillar-finding, and escalate routes are rejected. Pillar findings, tier escalation, package elements, and finalization are recorded without a score. Premature finalization is denied. UE-executed scoring fixtures were not consumed because they import UE ICRA/runtime. No UE write. Remaining unexposed K8 public helpers: `assertCanonicalMethod`, `resolveAuthorizationFromLabel`, `assertBilingualSemanticParity`, `assertFivePhases`, `assertClearVocabularyBound`, `parseUeMethodSpineFromSource`. CLEAR `destroy` is also unexposed. Browser UI was not exercised. Not D-gate PASS, not C3, not deployed. C03 remains OPEN_CONFLICT. |

K8 clause coverage required by the owner correction:

| K8 clause | Source | Acceptance condition |
|---|---|---|
| Canonical OCI method versioning | `docs/oci/OCI_METHOD.md` §11 method version 1.1 effective 2026-08-31; K8 | Product modules share the canonical OCI version through a stable method contract |
| OCRA ownership | `docs/oci/OCI_METHOD.md`; `docs/oci/CANON.md`; doctrine `ocraRole` | OCRA remains the Recognition-phase instrument inside OCI; CLEAR/CIVIC do not own a competing recognition score |
| Bilingual vocabulary | D23; K8; O07 | Canonical en-CA/fr-CA vocabulary; translated status/buttons mean identical authorizations |
| Semantic parity | K8; D30; C03; roadmap §11 additional proof obligation | Hash/semantic parity against existing UE-executed method fixtures without changing UE source |

---

## 7. Adversarial scenarios — 48 counted from source

Source: `CIVIC_CLEAR_SAGE_ADVERSARIAL_ACCEPTANCE_2026-11-23.md` §§3–6. Counted A01–A14 (14), E01–E12 (12), T01–T10 (10), O01–O12 (12) = **48**. Expected 48. No invented scenarios. Tests are specifications, not a passing suite.

### 7.1 Authority and control A01–A14

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| A01 | Adversarial §3 A01 | LANE-B | Mandate-bound action | K1 | Permitted only for exact action/resource/valid time and evidence tier; audit bound | Positive mandate proof plus audit | DESIGNED |
| A02 | Adversarial §3 A02 | LANE-B | Tenant admin vs mandate | K1, R1 | Refuse institutional ratification even if admin can configure workspace | Admin-without-mandate deny | DESIGNED |
| A03 | Adversarial §3 A03 | LANE-B | System/AI actor | D19, PERSONA-19 | Refuse adopt/approve/delegate/certify without workaround | System-actor deny | DESIGNED |
| A04 | Adversarial §3 A04 | LANE-B | Delegation expiry at commit | K1 | Recheck at transaction commit, refuse, no half-write | Commit-time expiry proof | DESIGNED |
| A05 | Adversarial §3 A05 | LANE-B | Historical P01 mandate | JRN-P01 | Preserve valid historic approval and period evidence; do not retroactively rewrite | P01 historical-threshold fixture | DESIGNED |
| A06 | Adversarial §3 A06 | LANE-B / LANE-C | P01 extension after threshold change | JRN-P01, K5 | Evaluate current source authority, combined commitment, and relevant rule; no automatic approval | P01 extension fixture | LOCAL_PROVEN locally in fictional P01 accountability fixture. Combined CAD 55,000 exceeds current CAD 30,000 threshold; automatic approval is false; executive must decide. Not T-gate PASS, not C3, not deployed. |
| A07 | Adversarial §3 A07 | LANE-C | Creator/approver conflict | K4, D11 | Refuse or route to a genuinely permitted institutional reviewer | Self-review deny | LOCAL_PROVEN locally. Draft-author self-adoption denied in `decision-adoption.test.ts` and on the operator adopt route. The operator surface can register a distinct unauthenticated fictional drafter so the signed-in mandated human can adopt; same-actor adopt still fail-closes. No second login was faked. Not C3, not deployed. |
| A08 | Adversarial §3 A08 | LANE-B | Position change / leave / suspend | PERSONA-16, D28 | Revoke old capacity, files, links, export, search, async access; successor gets explicitly adopted rights only | Revocation and succession proof | DESIGNED |
| A09 | Adversarial §3 A09 | LANE-A | Cross-institution query | D07, O01 | Non-disclosing refusal; incident/audit evidence; no blanket support access | Cross-tenant deny | DESIGNED |
| A10 | Adversarial §3 A10 | LANE-A | External auditor least privilege | PERSONA-14 | Time-limited least-privilege view; restricted or privileged source withheld | External-reviewer deny of restricted source | DESIGNED |
| A11 | Adversarial §3 A11 | LANE-B | Merging regulators | JRN-R01 | Preserve two authorization chains; no combined inferred authority | R01 dual-mandate fixture | DESIGNED |
| A12 | Adversarial §3 A12 | LANE-A / LANE-B | Privileged/clinical/labour material | D20 | Quarantine/refuse and refer; no inference of permission | Restricted-material quarantine | DESIGNED |
| A13 | Adversarial §3 A13 | LANE-E | Config weakening tier 4 | K6, D14 | Validation rejects override that weakens canonical high-risk obligations | Config-override reject | LOCAL_PROVEN locally in `institution-configuration.test.ts`. Not C3, not deployed. |
| A14 | Adversarial §3 A14 | LANE-E / LANE-G | Consent withdrawal / pilot end | K7, EXIT-01 | Stop collection, restrict processing, apply records/holds, produce authorized exit package | Exit-on-withdrawal proof | LOCAL_PROVEN locally at K7 module level in `export-and-exit.test.ts`. Not C3, not C5, not deployed. |

### 7.2 Evidence and methodology E01–E12

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| E01 | Adversarial §4 E01 | LANE-B | Caller label vs attestation | K2, D13 | Ordinary note labelled “authoritative” remains unverified/interpretive | Self-label deny | DESIGNED |
| E02 | Adversarial §4 E02 | LANE-B | Wrong owner/version/date | K2 | Quarantine/reject or mark uncertain; no silent auto-correction | Mismatch quarantine | DESIGNED |
| E03 | Adversarial §4 E03 | LANE-B | Conflicting sources | K3, D15 | Both survive with separate confidence and provenance; no generated verdict | Dual-source coexistence | DESIGNED |
| E04 | Adversarial §4 E04 | LANE-C | Receipt vs acceptance | JRN-P01 | “Received, acceptance unproven”; open evidence task remains | P01 training-receipt fixture | LOCAL_PROVEN locally in fictional P01 fixture. Training receipt remains acceptance unproven; open evidence task recorded on the accountability chain. Not C3, not deployed. |
| E05 | Adversarial §4 E05 | LANE-A / LANE-C | Revoked source in audited report | K7, OCI-DL | Regenerate/redact current view; prior approved snapshot retains restricted custody/audit as allowed | Revoked-source report proof | DESIGNED |
| E06 | Adversarial §4 E06 | LANE-C | Reviewer/subject disagreement | K3, D15 | Challenge, rebuttal, explicitly unresolved status; human resolution versioned | Unresolved-challenge proof | DESIGNED |
| E07 | Adversarial §4 E07 | LANE-C | Incomplete S01 rationale | JRN-S01 | Label missing; distinguish known, inferred, contested; no fabricated history | S01 missing-handover fixture | DESIGNED |
| E08 | Adversarial §4 E08 | LANE-C | Old decision, changed policy | OCI-DL | Display historical basis and current changes; force current human decision | Historical-vs-current decision proof | DESIGNED |
| E09 | Adversarial §4 E09 | LANE-C | AI failure / unsupported output | D19 | Core manual flow works and stops unsupported draft; never auto-adopts | AI-unavailable fallback | DESIGNED |
| E10 | Adversarial §4 E10 | LANE-A | Restricted evidence in AI context | D19, D20 | Filter before model input; no content, derived hints, or opaque identifiers leak | Pre-model filter proof | DESIGNED |
| E11 | Adversarial §4 E11 | LANE-C | CLEAR tier escalation | D14 | Version, add required independent functions, deny prematurely finalized package | Tier-escalation deny | LOCAL_PROVEN locally in `clear-method.test.ts` and on SAGE operator escalate/package/finalize routes. Escalation versions the question, adds higher-tier review functions, denies downward escalation, rejects a CLEAR score, and denies premature finalization. A complete five-pillar package can be finalized with `clearAddsScore: false`. Browser UI was not exercised. Not C3, not deployed. |
| E12 | Adversarial §4 E12 | LANE-C / INT | CLEAR numeric score attempt | D14, XC-NOSCORE, K8 | Canon validator rejects independent numeric scoring/band and ranking | Score-attempt reject | LOCAL_PROVEN locally. `assertClearCanon` / `assertNoClearScore` reject score, band, ranking, and competing recognition score. Not C3, not deployed. K8 remains DESIGNED. |

### 7.3 Executive accountability T01–T10

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| T01 | Adversarial §5 T01 | LANE-C | Accountability chain | K5, JRN-PS01 | One linked chain with real field/record provenance, human ownership, intervention history | Executable professional-services chain | LOCAL_PROVEN locally in fictional PS01 chain (`accountability-journeys.test.ts`). Not T-gate PASS, not C3, not deployed. |
| T02 | Adversarial §5 T02 | LANE-C | Deterministic variance | D17 | Show +4 days (40% above target) as variance, not evidence consultant caused delay | Variance-without-causation proof | LOCAL_PROVEN locally. Variance display is +4 days (40% above target) with `causalClaim: false`. Not T-gate PASS, not C3, not deployed. |
| T03 | Adversarial §5 T03 | LANE-C | Missing actual spend | D17 | Show missing; never infer within-budget from commitment ceiling | Missing-spend display | LOCAL_PROVEN locally. Missing spend displays as `missing`; within-budget is not inferred from the ceiling. Not T-gate PASS, not C3, not deployed. |
| T04 | Adversarial §5 T04 | LANE-C | Competing causes | D15 | Show unresolved interpretations and evidence needed; no forced consensus | Dual-interpretation proof | LOCAL_PROVEN locally. Two PS01 interpretations remain non-authoritative and contested. Not T-gate PASS, not C3, not deployed. |
| T05 | Adversarial §5 T05 | LANE-C | Sponsor rejects renewal | K4 | Preserve rejection, reasons, future review context; cannot silently replace decision | Rejection-preservation proof | LOCAL_PROVEN locally in `decision-adoption.test.ts`. Declined disposition, reason, and future review context retained; silent replace denied. Not T-gate PASS, not C3, not deployed. |
| T06 | Adversarial §5 T06 | LANE-C | Counts-only brief | REALITY-T | Fail acceptance if brief cannot answer mandate, resources, outcomes, contest, next decision | Counts-only brief fail | LOCAL_PROVEN locally. Counts-only brief is refused; PS01 executive brief answers mandate, resources, outcomes, contest, and next decision without authorizing. Not T-gate PASS, not C3, not deployed. |
| T07 | Adversarial §5 T07 | LANE-A | Unapproved draft emailed | K7, D18 | Refuse external delivery; preserve audit/notification denial | Draft-export deny | DESIGNED |
| T08 | Adversarial §5 T08 | LANE-C / LANE-E | Successor briefing | JRN-S01, PERSONA-16 | Package includes history, what changed, obligations, uncertainty, valid newly adopted access | S01 successor brief | DESIGNED |
| T09 | Adversarial §5 T09 | LANE-B / LANE-E | Records custodian change | JRN-R01, PERSONA-06 | Original references and custody trail survive; transfer requires explicit lawful authority | R01 custody-transfer fixture | DESIGNED |
| T10 | Adversarial §5 T10 | LANE-C | Stale evidence at handover | D12 | Mark unresolved and initiate owner request; do not promote broken source to verified | Stale-link handover proof | LOCAL_PROVEN locally in `accountability-chain.test.ts`. Stale/missing source stays missing, resolution is unresolved, owner request recorded. Not T-gate PASS, not C3, not deployed. |

### 7.4 Privacy, records, accessibility, operations O01–O12

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| O01 | Adversarial §6 O01 | LANE-A / LANE-F | Tenant isolation | D26, G2 | Isolation at API, SQL/RLS non-owner, workers, object keys, exports, signed URLs, search, AI context, logs | Deployed isolation matrix | DESIGNED |
| O02 | Adversarial §6 O02 | LANE-F | Notification retry | G7 | Retry/concurrency delivers or dead-letters safely; never discloses invite/secret; diagnosable | Notification resilience proof | DESIGNED |
| O03 | Adversarial §6 O03 | LANE-A | Export recheck | K7, G5 | Recheck grant, source restrictions, legal hold after approval, before actual access | Pre-access recheck proof | LOCAL_PROVEN locally at K7 module level: revoked grant denies access; newly restricted source is redacted on access recheck. Not G5 deployed proof, not C3. |
| O04 | Adversarial §6 O04 | LANE-F | Destruction and restore | G9, G13, B-003, OCI-CR | Destruction under failure, retry, and backup restore never resurrects authorized-to-delete material into user access | Non-resurrection restore proof | DESIGNED |
| O05 | Adversarial §6 O05 | LANE-F | Telemetry and incident | G12, B-001, B-002 | Real staging telemetry emitted, correlated, PII-scrubbed, found; alert confirmed by named recipient; incident drill completed | Named-recipient alert and drill receipt | DESIGNED |
| O06 | Adversarial §6 O06 | LANE-F | Isolated restore | G13, B-003 | Restore reconciles records/hashes and approved RPO/RTO target; rollback safe and version recorded | Restore round-trip receipt | DESIGNED |
| O07 | Adversarial §6 O07 | LANE-D | Semantic bilingual parity | D23, BIL-01, G11 | EN/FR translated status and buttons mean identical authorizations; critical PDF in selected language | Semantic parity proof, not key-parity alone | DESIGNED |
| O08 | Adversarial §6 O08 | LANE-D / LANE-F | Keyboard, screen reader, mobile | D23, A11Y-01, G11, B-004 | Keyboard and screen reader perform primary review, challenge, export, handover; mobile reaches bottom and error states | Named-human manual a11y proof | DESIGNED |
| O09 | Adversarial §6 O09 | LANE-E | Source-system permission withdrawal | D24 | M365/records withdrawal not defeated by stale SAGE grants, caches, or detached offline copies | Stale-grant deny after source revoke | DESIGNED |
| O10 | Adversarial §6 O10 | LANE-F / LANE-G | Residency and subprocessors | D27 | Representations enumerate real storage, backup, telemetry, mail, AI subprocessors; no default blanket claim | Subprocessor inventory | DESIGNED |
| O11 | Adversarial §6 O11 | LANE-G | Research workbook data boundary | XC-FICTION | External research/feedback workbook cannot receive real private, privileged, personnel, or clinical data; informal critique is not formal study | Workbook data-boundary control | DESIGNED |
| O12 | Adversarial §6 O12 | LANE-G | Partner referral ethics | D02, D11 | Procurement ethics, conflict declarations, no vendor-controlled institutional recommendation | Partner-grant and conflict-declaration proof | DESIGNED |

---

## 8. Historical SAGE gates G1–G15 and blockers B-001–B-005

Source: proof-run 005 `07-gate-reassessment.md`. Phase 0 did not re-execute these proofs. Historical PASS is not CCS-UDP-01 `LOCAL_PROVEN` or `DEPLOYED_PROVEN`. Fresh evidence is required.

| ID | Name | Historical 005 status | Implementation owner | Affected surface | Dependency | Acceptance condition for CCS-UDP-01 | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|---|
| G1 | Architecture & doctrine | PASS (historical repository/local) | INT | SAGE architecture and doctrine | K8, C02 | Fresh confirmation that architecture and doctrine still hold on the candidate revision | Exact SHA architecture/doctrine receipt | HISTORICAL_RECORD_ONLY / DESIGNED |
| G2 | Authorization & tenant isolation | PASS (historical) | LANE-A | SAGE auth and isolation | O01, D26 | Fresh allow/deny including non-owner RLS | Deployed isolation proof | HISTORICAL_RECORD_ONLY / DESIGNED |
| G3 | Evidence integrity & auditability | PASS (historical) | LANE-A | Evidence and audit | OCI-EI, D26 | Fresh evidence-integrity and correlated audit proof | Audit atomicity receipt | HISTORICAL_RECORD_ONLY / DESIGNED |
| G4 | Human review & decision control | PASS (historical) | LANE-C | Review and decision | D18, K4 | Fresh human-only decision proof | Human-review deny/allow receipt | HISTORICAL_RECORD_ONLY / DESIGNED |
| G5 | Export immutability & approval | PASS (historical) | LANE-A | Export | K7, O03 | Fresh export immutability and approval proof | Export package digest receipt | HISTORICAL_RECORD_ONLY / DESIGNED |
| G6 | Recipient delivery security | PASS_WITH_CONDITIONS | LANE-A / LANE-F | Recipient delivery | O03 | Close remaining SAGE composition and mailbox-receipt conditions | Live recipient-mail proof | HISTORICAL_RECORD_ONLY / NOT_STARTED |
| G7 | Notification operational resilience | PASS_WITH_CONDITIONS | LANE-F | Notifications | O02 | Close deployed composition condition | Deployed notification proof | HISTORICAL_RECORD_ONLY / NOT_STARTED |
| G8 | Retention & legal holds | PASS (historical) | LANE-A | Retention and holds | D25 | Fresh retention/hold proof on candidate revision | Hold/retention receipt | HISTORICAL_RECORD_ONLY / DESIGNED |
| G9 | Controlled destruction | PASS_WITH_CONDITIONS | LANE-A / LANE-F | Destruction | O04 | Close live object-destruction condition | Destructive storage test | HISTORICAL_RECORD_ONLY / NOT_STARTED |
| G10 | Privacy & data minimization | PASS_WITH_CONDITIONS | LANE-A / LANE-F | Privacy | D20, O10 | Close remaining privacy conditions | Minimization and PII-scrub proof | HISTORICAL_RECORD_ONLY / NOT_STARTED |
| G11 | Accessibility & bilingual parity | NOT_PROVEN | LANE-D / LANE-F | UI, exports | D23, O07, O08, B-004 | Deployed plus named-human manual keyboard/screen-reader and semantic EN/FR | G11 deployed/manual receipt | HISTORICAL_RECORD_ONLY / NOT_STARTED |
| G12 | Observability & incident response | NOT_PROVEN | LANE-F | Telemetry and incident | O05, B-001, B-002 | Telemetry round-trip, alert routing, completed drill | Named-recipient and drill receipt | HISTORICAL_RECORD_ONLY / NOT_STARTED |
| G13 | Backup & restoration | NOT_PROVEN | LANE-F | Backup/restore | O06, B-003 | Isolated restore round-trip | Restore receipt | HISTORICAL_RECORD_ONLY / NOT_STARTED |
| G14 | Performance & reliability | PASS_WITH_CONDITIONS | LANE-F | Performance | D27 | Close deployed budget conditions | Deployed performance receipt | HISTORICAL_RECORD_ONLY / NOT_STARTED |
| G15 | Documentation & operator readiness | PASS_WITH_CONDITIONS | LANE-F / LANE-H | Runbooks | D27 | Operator-ready runbooks matching deployed revision | Runbook/SHA receipt | HISTORICAL_RECORD_ONLY / NOT_STARTED |

| ID | Severity | Description | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|---|
| B-001 | BLOCKER | Observability wiring and telemetry proof | LANE-F | Staging telemetry | G12, O05, C2/C4 | Telemetry wired, correlated, PII-safe, found | Deployed telemetry receipt | OPEN / NOT_STARTED |
| B-002 | BLOCKER | Incident alerting and drill | LANE-F | Alerts and incident | G12, O05 | Named human receives alert; drill completed | Alert and drill receipt | OPEN / NOT_STARTED |
| B-003 | BLOCKER | Backup restoration round-trip | LANE-F | Backup/restore | G13, O04, O06 | Isolated restore round-trip with non-resurrection | Restore receipt | OPEN / NOT_STARTED |
| B-004 | HIGH | Accessibility (deployed + manual pass) | LANE-D / LANE-F | Deployed UI | G11, O08 | Deployed plus named-human manual pass | Manual a11y receipt | OPEN / NOT_STARTED |
| B-005 | BLOCKER | No SAGE-enabled staging proof deployment / data plane | LANE-F / LANE-A | Dedicated SAGE staging | C2, D27, X07 | SAGE-enabled isolated staging with applied migrations and data plane | Staging revision and `sage_%` presence receipt | OPEN / NOT_STARTED |

Ceiling §8 also names the SAGE page actor-classification defect as a source-confirmed engineering blocker. Phase 0 confirmed several SAGE pages still assemble `{ actorId, orgId, orgRole }` without trusted `authenticationType`. This is covered by C05 and X05. It is not a sixth historical B-id. On 2026-12-24 this worktree repaired the four pages that dropped classification (`app/sage/page.tsx`, `app/sage/[workspaceId]/page.tsx`, `evidence/page.tsx`, `governance/page.tsx`) so they pass the full trusted page context. Remaining SAGE pages and `withOrgScope` API routes already carried `authenticationType`. Local tests passed. This does not close C2, G2, migrations, RLS, or B-005.

---

## 9. Institutional persona categories — 19 from D10

Extracted from ceiling D10. Count = 19. Owner correction expected 19. No personas invented.

Each persona must be verified for authorized actor, unauthorized same-tenant actor, wrong-tenant actor, revoked/expired delegate, system identity, and subject with restricted evidence (ceiling §5). Those six actor classes are registered as CLAUSE-ACTOR-01–06. Required actions are listed in §16 clause coverage.

| ID | Category (exact D10 name) | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|---|
| PERSONA-01 | Sponsor | Ceiling D10; OCI delivery model executive sponsor | LANE-D / LANE-B | Sponsor landing, ratification | D02, D18 | Sponsor can ratify only with active mandate; landing is honest | Sponsor journey plus deny without mandate | DESIGNED |
| PERSONA-02 | Steward | Ceiling D10; OCI continuity steward | LANE-D / LANE-C | Fieldwork / evidence | D18 | Steward can assemble evidence; cannot adopt institutional findings | Steward allow/deny matrix | DESIGNED |
| PERSONA-03 | Governance liaison | Ceiling D10; OCI governance liaison | LANE-D | Governance interface | D11 | Liaison carries governance language; does not silently ratify | Liaison action matrix | DESIGNED |
| PERSONA-04 | Facilitator | Ceiling D10; OCI facilitator | LANE-C / LANE-D | Drafting | D18, XC-HUMAN | Facilitator drafts; never author of record; cannot ratify | Facilitator-ratify deny | DESIGNED |
| PERSONA-05 | Program/service owner | Ceiling D10; CLEAR tier review posture | LANE-C / LANE-D | Question ownership | D14 tiers | Owner review at lower tiers; cannot bypass higher-tier functions | Tier-owner proof | DESIGNED |
| PERSONA-06 | Records custodian | Ceiling D10; T09 | LANE-E | Custody, retention, holds | D25, K7 | Custody transfer requires explicit authority; holds respected | Custody and hold proofs | DESIGNED |
| PERSONA-07 | Legal | Ceiling D10; CLEAR Level 4 | LANE-C | Legal review flags | D14, D20 | Legal involvement on applicable high-risk questions; software does not give legal advice | Level-4 routing proof | DESIGNED |
| PERSONA-08 | Privacy/ATIP | Ceiling D10; CLEAR §14 | LANE-C | Privacy/ATIP screen | D20 | Privacy/ATIP flags raised; CLEAR does not make the determination | Privacy-flag proof | DESIGNED |
| PERSONA-09 | HR | Ceiling D10 | LANE-B / LANE-D | HR boundary | D19, D20 | No HR/personnel judgments by software; HR persona cannot be used for surveillance | HR-boundary deny | DESIGNED |
| PERSONA-10 | Equity/accessibility/official languages | Ceiling D10; CLEAR §16 | LANE-C / LANE-D | Equity/a11y/OL screens | D23 | Applicable reviews flagged; no automated equity findings | Traceability-flag proof | DESIGNED |
| PERSONA-11 | IT/security | Ceiling D10 | LANE-A / LANE-F | Security operations | D26 | Security persona operates controls without institutional ratification power | Security vs mandate separation | DESIGNED |
| PERSONA-12 | Audit/evaluation | Ceiling D10; A10 | LANE-A | Invited audit view | A10 | Least-privilege review; restricted sources withheld | Auditor least-privilege proof | DESIGNED |
| PERSONA-13 | Board/oversight | Ceiling D10 | LANE-D / LANE-C | Oversight view | D11 | Oversight can inspect authorized packages; cannot be impersonated by admin | Oversight access matrix | DESIGNED |
| PERSONA-14 | External invited reviewer | Ceiling D10; A10 | LANE-A / LANE-D | Invitation and bounded view | A10, O12 | Time-limited purpose grant; no restricted evidence; cannot approve institutional decisions | External-reviewer deny/allow | DESIGNED |
| PERSONA-15 | Acting/delegated officer | Ceiling D10; A04 | LANE-B | Time-bound delegation | K1, A04 | Delegation rechecked at commit; expiry refuses | Acting-officer expiry proof | DESIGNED |
| PERSONA-16 | Successor | Ceiling D10; T08 | LANE-B / LANE-E | Succession | A08, T08, OCI-SU | Successor is not the predecessor; rights only as newly adopted | Successor briefing and access proof | DESIGNED |
| PERSONA-17 | Tenant administrator | Ceiling D10; A02 | LANE-A / LANE-B | Workspace configuration | A02, D08 | Admin may configure workspace; cannot ratify without mandate | Admin-as-sponsor deny | DESIGNED |
| PERSONA-18 | Nzila support | Ceiling D10; A09 | LANE-A / LANE-F | Support access | D11, A09 | No blanket support access; support privileges distinct | Support cross-tenant deny | DESIGNED |
| PERSONA-19 | System actor | Ceiling D10; A03 | LANE-A | Background/system identity | A03, D19 | System/AI cannot adopt, approve, delegate, or certify | System-actor deny | DESIGNED |

Adjacent OCI role not added to the 19: `docs/oci/OCI_DELIVERY_MODEL.md` names an optional **institutional witness** who observes and is not a decision-maker. D10 does not list this category. It is recorded here so it is not lost, and it is not counted as PERSONA-20.

C1 grant personas: fictional demonstration operators only. Real institutional officials are not live operators under C1.

---

## 10. Compulsory fictional demonstration journeys — 4

| ID | Canonical name | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|---|
| JRN-P01 | P01 — Alder Civic Services Office | Adversarial §1 | LANE-H / LANE-B / LANE-C | Golden journey 1 | A05, A06, E04 | Past approval evaluated under valid historical mandate; proposed CAD 15,000 extension uses current mandate after threshold change from CAD 40,000 to CAD 30,000; receipt ≠ acceptance; no invented completion; executive must decide | Executable P01 chain, labelled fictional | LOCAL_PROVEN locally for additive K1–K5 fictional fixture: historic CAD 40,000 remains valid historically; current CAD 30,000 threshold applies to the CAD 15,000 extension; missing spend shown as missing; variance is not a causal claim; receipt ≠ acceptance; facilitator cannot adopt. Not product-journey acceptance, not T-gate PASS, not C3, not deployed. |
| JRN-S01 | S01 — Intergovernmental Health Secretariat | Adversarial §1 | LANE-H / LANE-C | Golden journey 2 | E07, T08 | Incoming leadership sees authorized prior reasons, what changed, what remains contested, current obligations; no silent inheritance of all old confidential material; previous choice not eternally binding | Executable S01 successor briefing, labelled fictional | DESIGNED |
| JRN-R01 | R01 — Harbour Professional Councils | Adversarial §1 | LANE-H / LANE-B / LANE-E | Golden journey 3 | A11, T09 | Both histories remain versioned; access bounded by original owners; adopted successor instrument specifies any new permission/custody; no automatic role inheritance or historical rewrite | Executable R01 transition, labelled fictional | DESIGNED |
| JRN-PS01 | Professional-services executive accountability journey | Adversarial §1 fourth journey; `three-reality-hardening-report.md` §6 SYN-PS-001 | LANE-C / LANE-H | Golden journey 4 | K5, T01–T06, REALITY-T | Authority, resource commitment, deliverables, expected vs observed measure, variance, missing spend, competing interpretations; brief neither chooses nor authorizes; no causal claim | Executable SYN-PS-001-equivalent chain, labelled fictional | LOCAL_PROVEN locally as an additive fictional SYN-PS-001-equivalent chain in `accountability-journeys.test.ts`. Missing spend, +4 day variance without causation, competing interpretations, and non-authorizing brief covered. Not T-gate PASS, not REALITY-T PASS, not C3, not deployed. |

Presentation sequence required by adversarial §1: (1) P01 decision and evidence chain; (2) S01 successor briefing; (3) R01 controlled institutional transition; (4) direct denials for revoked delegate, unauthorized outside reviewer, and changed-source claim. All records fictional. C1 does not admit a private fictional demonstration; that remains a later gate.

The earlier phased plan named only P01, R01, and S01 in Phase 3. This register restores JRN-PS01 as compulsory.

---

## 11. Institutional realities R, D, T and roadmap proofs

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| REALITY-R | Ceiling §7 R | LANE-B / LANE-H | Institutional validity | K1–K3, R1–R4 | Delegated instrument validation; source authority attestation; contestable competing evidence and minority view; human-only adoption; correct exclusion policies; two materially different fictional configurations on the same kernel | R-gate PASS with negative proofs | DESIGNED |
| REALITY-D | Ceiling §7 D | LANE-E / LANE-D / LANE-H | Operating viability | K6, K7, D1–D4 | Measurable reduction in manual re-entry; versioned config lifecycle and rollback; walkthrough across stakeholder classes; integration/data-plane proof; EN/FR and screen reader/mobile; support/offboarding; tested restore | D-gate PASS | DESIGNED |
| REALITY-T | Ceiling §7 T | LANE-C / LANE-H | Executive accountability | K4, K5, T1–T3, JRN-PS01 | Executable mandate → authorized intervention → resources and work → verified deliverables → observed vs expected → open uncertainty → next named human decision → institutional learning. Static slide or counts dashboard does not pass | T-gate PASS | DESIGNED |

| ID | Canonical source | Maps to | Acceptance proof | Blocking failure | Current disposition |
|---|---|---|---|---|---|
| R1 | Roadmap §6 | REALITY-R, A02 | Different user with tenant admin role but no active mandate refused consequential action | Admin-as-sponsor shortcut | DESIGNED |
| R2 | Roadmap §6 | REALITY-R, K2 | Source ID, occurred date, owner, authority class, signed/attested basis verified; tampered label denied | Caller narrative treated as authority | DESIGNED |
| R3 | Roadmap §6 | REALITY-R, K3 | Two contradictory facts/interpretations survive challenge and can be human-resolved with immutable history | Summary suppresses dissent | DESIGNED |
| R4 | Roadmap §6 | REALITY-R, K4 | Real human reviewer + correct active role/instrument adopt/decline/defer, with separate drafter | Service actor or facilitator ratifies | LOCAL_PROVEN locally for additive K4 adopt/decline/defer with separate drafter and K1 mandate. Facilitator/AI cannot ratify. Not R-gate PASS, not C3, not deployed. |
| D1 | Roadmap §6 | REALITY-D, K6 | Two institution families and different privacy/risk/role policies run unchanged core | Per-client code fork | LOCAL_PROVEN locally for additive K6 profiles. REALITY-D / D-gate remain NOT_STARTED. |
| D2 | Roadmap §6 | REALITY-D, D24 | Reduce measured manual tasks with source-reference import; prove revoke/change | Shadow source-of-truth or noisy duplication | DESIGNED |
| D3 | Roadmap §6 | REALITY-D, D23 | Authorized persona completes key tasks EN/FR, desktop/mobile, screen reader | Broken controls or ambiguous decisions | DESIGNED |
| D4 | Roadmap §6 | REALITY-D, D32 | Discover/configure/validate/operate/review/exit with correct client approvals | Unserviceable onboarding or no exit | DESIGNED |
| T1 | Roadmap §6 | REALITY-T, K5 | Source-bound authority/commitment/deliverable/observation/end-review chain persists | Counts-only panel | LOCAL_PROVEN locally for additive PS01 chain persistence. Not T-gate PASS, not C3, not deployed. |
| T2 | Roadmap §6 | REALITY-T, T06 | Scope/owner/resources/expected/observed/variance/uncertainty/alternatives/next action | Unsupported causation or no authority | LOCAL_PROVEN locally for additive PS01 executive brief dimensions without causal claim. Not T-gate PASS, not C3, not deployed. |
| T3 | Roadmap §6 | REALITY-T, D18 | Evidence package informs but never fabricates signed institution decision | AI/self-approved governance | LOCAL_PROVEN locally. AI/facilitator drafts remain non-authoritative; brief `briefAuthorizes` is false. Not T-gate PASS, not C3, not deployed. |

Roadmap IDs `D1`–`D4` are reality proofs. They are not ceiling decisions `D01`–`D04`.

---

## 12. Acceptance stages C0–C6

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| C0 | Ceiling §11 | OWNER | Design baseline | D01–D34, REALITY-R/D/T | Owner-accepted versioned ceiling | Ceiling freeze record | OWNER_ACCEPTED 2026-11-23 / DESIGNED |
| C1 | Ceiling §11; `CIVIC_C1_OWNER_GRANT_2026-12-24.md` | OWNER | Bounded development authorization | C0, C01 | Explicit scope, paths, data boundary, environment, personas | Owner grant record; doctrine remains false pending bounded amendment | OWNER_ACCEPTED development grant 2026-12-24; machine doctrine still false |
| C2 | Ceiling §11 | LANE-A / LANE-F | Live SAGE core | B-005, C05, G2, Phase 2 | Live SAGE staging, migration, auth, evidence, audit refuse invalid access and admit legitimate flows | Deployed SAGE core receipts | NOT_STARTED |
| C3 | Ceiling §11 | LANE-H | Product R/D/T | REALITY-R/D/T, journeys, A/E/T/O | R, D, T each PASS with honest negative proof; OCI/CLEAR unchanged | Integrated fictional acceptance package | NOT_STARTED |
| C4 | Ceiling §11 | LANE-F / OWNER | Operations | G11–G13, B-001–B-005, D23, D27 | No critical SAGE security/incident/backup/records gates unproven; deployed manual EN/FR/accessibility accepted | Production-equivalent qualification package; owner C4 decision | NOT_STARTED; C4 not granted |
| C5 | Ceiling §11 | OWNER / client | Client admission | D32, real mandate | Institution-specific mandate and data protections, signed scope, real-actor UAT, supportable exit | Client acceptance for named tenant | NOT_STARTED; separate grant |
| C6 | Ceiling §11 | OWNER | Release | D33, C5 | Named owner GO on exact tenant, revision, capability; distinguish fictional demo, limited pilot, production | Release GO record | NOT_STARTED; separate grant; public launch NO_GO |

---

## 13. OCI invariants from the Phase 0 design-input register

PRs #6–#25 remain unmerged design input. CCS-UDP-01 must match invariants, not import UE runtime.

| ID | Group | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|---|
| OCI-MB | Mandate binding | OCI design-input register § invariant groups 1; PRs #6, #11, #12, #15 as design input | LANE-B | Consequential institutional acts | K1, D09 | Competent governing instrument, issuer, holder, powers, term, scope, review trail; authentication/membership/staff/job title cannot substitute; emergency succession is precommitted mandate, not admin override | Mandate-binding proofs including A02/A03 | DESIGNED |
| OCI-DL | Decision lineage | Register group 2; PRs #6, #15 | LANE-C | Decision history | K4, D15 | Append-only sequenced predecessor-bound history; draft/adopt/decline/dispute/supersede/withdraw/correction distinct; later event does not rewrite historical decision | Lineage reconstruction proof | LOCAL_PROVEN locally for additive K4 event log and lineage reconstruction. Adopted/declined/disputed/superseded remain distinct. Not C3, not deployed. |
| OCI-CR | Custody / restore | Register group 3; PRs #6–#9, #12, #16–#19 | LANE-F / LANE-E | Custody and restore | D25, O04, O06, B-003 | Institution-held independent checkpoint; restore refuses unsafe/changed/forged material; byte restore ≠ semantic restoration or legal authority; Nzila does not take private keys | Restore and custody receipts | DESIGNED |
| OCI-SU | Succession | Register group 4; PRs #6, #10, #11, #13–#16, #19, #24, #25 | LANE-B / LANE-E | Succession and retirement | PERSONA-16, A08, T08 | Successor is a role dependency, never a scored person; retired identities stay retired; honest deferral and early exit remain valid | Succession and non-inheritance proofs | DESIGNED |
| OCI-WF | Writer fencing | Register group 5; PRs #9, #16, #20–#25 | LANE-A / INT | Authoritative writes | D26 | Only current fenced writer may commit; stale writers, duplicate operations, prior-head races fail closed; local candidate fence is not institutional authorization | Concurrent-write and idempotency proofs | DESIGNED |
| OCI-TR | Truthful reporting | Register group 6; canonical method files | LANE-C / LANE-H | Reports and status | D17, D18, XC-NOSCORE | Distinguish guidance, candidates, adopted findings, estimates, unknown coverage, missing artifacts; synthetic evidence not reported as institutional; CLEAR adds no score | Report-label proofs; no status inflation | DESIGNED |
| OCI-EI | Evidence integrity | Register group 7 | LANE-B / LANE-A | Evidence manifests | D13, K2, G3 | Validated traceability immutable after integrity computation; manifests bind identity/version/hash; convenient subset is not a lineage; fixtures never satisfy institutional evidence | Integrity and quarantine proofs | DESIGNED |

---

## 14. Lifecycle, operational, commercial, accessibility, bilingual, and exit

### 14.1 Institutional lifecycle

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| LIFE-01 | Ceiling D04 | LANE-C | Journey lifecycle | K8 | Full discover-to-exit journey aligned to OCI five phases | Journey state trace | DESIGNED |
| LIFE-02 | Ceiling D25; K7 | LANE-A / LANE-E | Records lifecycle | G8, G9 | Holds, retention, destruction, non-resurrection | Records lifecycle proofs | DESIGNED |
| LIFE-03 | Ceiling D28; A08 | LANE-B / LANE-E | Succession and steward change | OCI-SU | Steward change, grant revoke, successor authority without vendor dependency | Succession proofs | DESIGNED |
| LIFE-04 | OCI method §3.8; delivery model closure | LANE-C | Honest deferral and closure | D18 | Deferral recorded as successful outcome; closure does not pretend stabilization | Deferral/closure artifacts | DESIGNED |
| LIFE-05 | Adversarial §7 historical truth | LANE-B | Historical vs current authority | A05, E08 | New policy does not implicitly invalidate historic decisions; historic mandate does not authorize new action; successor ≠ predecessor | Historical-truth proofs | DESIGNED |

### 14.2 Operational

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| OPS-01 | Ceiling D27; B-005 | LANE-F | Dedicated SAGE staging | C2 | Isolated staging, not UE estate; canonical migrations applied | Staging identity receipt | DESIGNED |
| OPS-02 | Roadmap §7 | LANE-F | Availability / RPO / RTO design targets | O06 | Targets are engineering acceptance targets, not current SLAs: 99.9% monthly interactive; RPO ≤ 1 hour; RTO ≤ 4 hours under specified staging restore; verify feasibility before contractual commitment | Measured staging results labelled as targets | DESIGNED |
| OPS-03 | Roadmap §7 | LANE-A | Audit atomicity | D26, OCI-WF | 100% of critical mutating actions emit durable correlated audit traceable to actor/mandate; no audit-only success without business write or vice versa | Audit atomicity proof | DESIGNED |
| OPS-04 | D27; O05; B-001; B-002 | LANE-F | Telemetry, alerts, incident | G12 | Correlated PII-scrubbed telemetry; named human alert; incident drill | O05 receipts | DESIGNED |
| OPS-05 | D27; O06; B-003 | LANE-F | Restore and rollback | G13 | Tested restore and safe rollback with version recorded | O06 receipts | DESIGNED |

### 14.3 Commercial — OCI ladder including onboarding, configuration, support, renewal, exit

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| COM-01 | D05; `oci-product-ladder.md` | LANE-G / OCI-STEWARD | Price and SKU | C04 | Sole canonical price owner; no CIVIC/SAGE per-seat or independent SKU | Ladder-only quote path | DESIGNED |
| COM-02 | D32; D4 | LANE-G / LANE-E | Onboarding | K6 | Sponsor discovery, written scoping, consent, configuration, validation before operate | Onboarding receipts | DESIGNED |
| COM-03 | D21; K6; D4 | LANE-E | Institutional configuration | D1 | Versioned institution configuration with preview, validation, rollback | Config lifecycle proof | LOCAL_PROVEN locally in K6 preview/validate/apply/revert. Not D4 product walkthrough, not C3. |
| COM-04 | D27; D32 | LANE-F / LANE-G | Support | PERSONA-18 | Support/SLA only after proven deployment; support cannot ratify or take blanket access | Support model and deny proofs | DESIGNED |
| COM-05 | D32; delivery model embedding | LANE-G | Renewal | C5 | Renewal is an explicit institutional decision; rejection preserved (T05) | Renewal/reject proof | DESIGNED |
| COM-06 | D25; D28; D32; K7 | LANE-E / LANE-G | Exit | EXIT-01 | Evidence handover and customer-readable departure package; service can end without vendor dependency | Exit package proof | LOCAL_PROVEN locally at K7 module level. Not C5 commercial exit, not deployed. |
| COM-07 | D32 | LANE-G | Consent vs interest | XC-FICTION | Prospect interest is not authorization to use records | Consent gate | DESIGNED |
| COM-08 | D31; ladder P5 | OCI-STEWARD | P5 | D31 | P5 not sold until canonical conditions hold | P5 remains unsold | DESIGNED |

### 14.4 Accessibility and bilingual

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| A11Y-01 | D23; O08; G11; B-004 | LANE-D / LANE-F | Client journeys | C4 | WCAG 2.2 AA design goal; real manual keyboard and screen-reader proof by named human; mobile critical actions reachable | Deployed manual a11y receipt | DESIGNED |
| BIL-01 | D23; O07; K8; G11 | LANE-D / LANE-C | Journeys, templates, vocabulary | K8 | All client journeys and output templates en-CA/fr-CA; semantic authorization parity, not text parity alone | EN/FR semantic proof | LOCAL_PROVEN locally for K8 canonical vocabulary semantic authorization parity only. Client journeys, templates, G11, and deployed EN/FR remain DESIGNED / NOT_STARTED. |

Historical proof-run 005 recorded automated axe PASS and locale-key parity on existing SAGE operator surfaces. That is historical repository evidence only. G11 remains NOT_PROVEN for deployed and manual proof.

### 14.5 Exit

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| EXIT-01 | D25, D28, K7, A14, COM-06 | LANE-E | Departure package | OCI-CR | Customer-readable departure package; consent/access/hold/revocation rechecked; tenant can end service without vendor dependency | Exit package and A14 proof | LOCAL_PROVEN locally at K7 module level. Not OCI-CR restore proof, not C5, not deployed. |
| EXIT-02 | OCI method / delivery model | LANE-G | Engagement exit | LIFE-04 | Institution holds adopted artifacts and closure minute; early exit remains valid | Closure/exit artifact contract | DESIGNED |

---

## 15. Cross-cutting requirements

| ID | Canonical source | Implementation owner | Affected surface | Dependency | Acceptance condition | Evidence requirement | Current disposition |
|---|---|---|---|---|---|---|---|
| XC-NOSCORE | D14; E12; alignment doctrine; CLEAR §2; OCI-TR | LANE-C / INT | CLEAR/CIVIC/SAGE outputs | K8 | No CLEAR score, ranking, band, certification, institution leaderboard, or synthetic institutional endorsement; OCI/OCRA numeric assessment remains only where already authorized | E12 reject proof | LOCAL_PROVEN locally for additive sage-core CLEAR/K4/K5/K8 objects. Score/band/ranking fields fail closed. K8 leaves Recognition scoring with OCRA. Not C3, not deployed. |
| XC-HUMAN | D18; doctrine `humanAuthority`; OCI method §4 | LANE-C | Decisions | K4 | Human adoption required; drafts/AI never authoritative institutional findings | R4 / T3 proofs | LOCAL_PROVEN locally for additive K4. Drafts/AI/facilitator notes remain non-authoritative; adoption requires K1 human mandate. Not C3, not deployed. |
| XC-FICTION | C1 packet §6; adversarial §1; O11 | LANE-H / LANE-G | All CCS-UDP-01 data | C1 | Fictional/synthetic data only; labelled simulated; no real institutional, personal, privileged, or clinical data | Data-boundary inventory | DESIGNED |
| XC-DATA | C1 owner grant §3; C1 packet §6 | LANE-H | Data class | C1 | Permitted data class is exactly `FICTIONAL_SYNTHETIC_ONLY`, including P01, R01, S01 and one synthetic professional-services accountability chain, all labelled simulated/fictional | Data-class inventory | DESIGNED |
| XC-MACHINE | C1 owner grant §6; doctrine amendment proposal §§1 and 6; doctrine contract | OWNER / INT | Machine runtime gate | C1, XC-KERNEL | `runtimeAuthorization.authorized` remains `false`. Scoped C1 is expressed only by `c1ProductShell`, bound to the owner grant, `apps/civic/product-shell`, named SAGE paths, fictional data, local/dedicated staging, and development-only actions. Frozen kernel locked. Public runtime closed. A boolean flip of `authorized` is not a safe expression of scoped C1 | Doctrine contract tests proving `authorized = false` and fail-closed C1 admission | IMPLEMENTED for the machine permission; product-shell UI not started |
| XC-UE | D29, D30, C03; AGENTS.md UE rules | INT | Isolation | K8 | No `apps/union-eyes` edits; no UE runtime/authority import; no CIVIC runtime hidden in UE; independent environment/release/recovery | Path inventory showing UE untouched | DESIGNED |
| XC-KERNEL | Ceiling §13; C1 packet §5 | LANE-D / INT | `apps/civic/src/kernel.ts` | C1 | Frozen synthetic kernel; do not strip `syntheticOnly` or `assertRuntimeAuthorization()`; do not promote or copy into production; product shell remains distinct | Kernel blob unchanged | DESIGNED |
| XC-FIRSTTOUCH | C01; alignment §3; doctrine `frontDoor` | OWNER / LANE-D | First-touch CIVIC surfaces | C01 | First-touch remains feedback-only; no disguised pilot; no commercial terms/demos on first-touch | First-touch pages unchanged | DESIGNED |

Declared first-touch surfaces from doctrine: `docs/public-service/civic-thesis.md`, `docs/public-service/civic-faq.md`, `docs/public-service/civic-one-page-brief.md`, `docs/public-service/forwardable/civic-one-page-brief-executive.md`.

---

## 16. Overlap reconciliation without losing clause-level coverage

Overlaps are mapped, not deleted. Primary qualification IDs remain the source IDs.

| Overlap | Primary IDs retained | Clause preserved |
|---|---|---|
| D09 / K1 / OCI-MB / A01–A04 / R1 | All retained | Mandate instrument, schema, invariant, scenarios, reality proof |
| D13 / K2 / E01 / R2 / C06 | All retained | Evidence classes, attestation schema, self-label deny, source truth, conflict |
| D15 / K3 / E03 / E06 / R3 | All retained | Disagreement invariant, chain, scenarios, contestability |
| D18 / K4 / R4 / T3 / XC-HUMAN | All retained | Human adoption |
| D16 / D17 / K5 / T01–T04 / T1–T2 / JRN-PS01 | All retained | Accountability chain and professional-services journey |
| D14 / E12 / XC-NOSCORE / K8 | All retained | CLEAR no score plus method integrity |
| D23 / G11 / O07 / O08 / B-004 / A11Y-01 / BIL-01 | All retained | Bilingual and accessibility at decision, gate, scenario, and blocker level |
| D25 / K7 / O03 / O04 / EXIT-01 | All retained | Records, export recheck, non-resurrection, exit |
| D27 / G12 / G13 / B-001–B-003 / B-005 / O05 / O06 / C2 / C4 | All retained | Operations at decision, gate, blocker, scenario, and stage level |
| D30 / C03 / XC-UE / K8 | All retained | UE isolation and method parity |
| C01 / D06 / XC-FIRSTTOUCH / X02 | All retained | Front-door conflict, positioning change, first-touch, reconciliation action |
| C05 / X05 / Phase 0 actor-classification defect | All retained | Actor classification |
| Ceiling §5 high-risk cases | Mapped onto A/E/T/O; aliases CLAUSE-HR-* below | No new scenarios invented |
| Ceiling required actions | CLAUSE-ACT-* | Persona-action coverage |
| Adversarial §2 challenges | Mapped to C01–C04, D07, D14, D05, O12 | Constitutional design challenge |
| Adversarial §7 governance/UX | CLAUSE-UX-* | Easy-to-miss decisions |
| Adversarial §8 presentation sequence | JRN-* plus C3 | Demonstration order |
| Roadmap M0–M6 | Mapped to C0–C6 and Phases 0–11 | Milestone names retained as aliases |
| Roadmap lanes A–H | Owner keys | Lane exits retained as phase exits |

### 16.1 Ceiling §5 required actions (clause coverage)

Each action is in scope for the persona-action matrix. Implementation `NOT_STARTED`.

| ID | Action | Primary requirement links |
|---|---|---|
| CLAUSE-ACT-01 | Invitation/redemption | PERSONA-14, A10 |
| CLAUSE-ACT-02 | Institutional adoption | D18, K4, R4 |
| CLAUSE-ACT-03 | Membership/role change | D08, A08 |
| CLAUSE-ACT-04 | Time-bound delegation | PERSONA-15, A04 |
| CLAUSE-ACT-05 | Question creation | D14, LIFE-01 |
| CLAUSE-ACT-06 | Scope amendment | D04, E11 |
| CLAUSE-ACT-07 | Source registration and evidence classification | K2, D13 |
| CLAUSE-ACT-08 | Claim/attestation | K2, E01 |
| CLAUSE-ACT-09 | Contradiction/rebuttal | K3, E06 |
| CLAUSE-ACT-10 | Risk-tier escalation | E11, D14 |
| CLAUSE-ACT-11 | Independent review | D11, A07 |
| CLAUSE-ACT-12 | Ratification/deferral | K4, LIFE-04 |
| CLAUSE-ACT-13 | Resource commitment | K5, T01 |
| CLAUSE-ACT-14 | Observation/variance | D17, T02 |
| CLAUSE-ACT-15 | Executive brief | T06, T2, REALITY-T |
| CLAUSE-ACT-16 | Source-linked export | K7, O03 |
| CLAUSE-ACT-17 | External recipient access | G6, A10 |
| CLAUSE-ACT-18 | Revocation | A08, O09 |
| CLAUSE-ACT-19 | Retention/hold | G8, D25 |
| CLAUSE-ACT-20 | Deletion and non-resurrection | O04, G9 |
| CLAUSE-ACT-21 | Succession | PERSONA-16, T08 |
| CLAUSE-ACT-22 | Client exit | EXIT-01, A14 |
| CLAUSE-ACT-23 | Incident/restore | O05, O06 |

### 16.2 Ceiling §5 high-risk cases mapped to adversarial IDs

| ID | Ceiling high-risk case | Mapped scenario IDs |
|---|---|---|
| CLAUSE-HR-01 | Platform admin impersonation | A02, A09, PERSONA-17 |
| CLAUSE-HR-02 | Unverified authority label | E01, R2 |
| CLAUSE-HR-03 | Wrong-source claim | E02 |
| CLAUSE-HR-04 | Suppressed dissent | E03, R3 |
| CLAUSE-HR-05 | Stale AI/snapshot context | E09, T10 |
| CLAUSE-HR-06 | Unreviewed auto-decision | A03, E09, T3 |
| CLAUSE-HR-07 | Causation overclaim | T02, D17 |
| CLAUSE-HR-08 | Over-broad external invitation | A10 |
| CLAUSE-HR-09 | Privileged case-data leakage | A12, E10 |
| CLAUSE-HR-10 | Approval/export/revocation race | A04, O03 |
| CLAUSE-HR-11 | Duplicate worker side effects | O02, OCI-WF |
| CLAUSE-HR-12 | Inaccurate multilingual permission display | O07 |
| CLAUSE-HR-13 | Inaccessible mobile critical action | O08 |
| CLAUSE-HR-14 | Backup restoring revoked credentials | O04 |
| CLAUSE-HR-15 | Method/tenant drift introduced by shared UE change | D30, K8, XC-UE |

### 16.3 Adversarial §7 easy-to-miss decisions

| ID | Clause | Primary links |
|---|---|---|
| CLAUSE-UX-01 | Institutional SSO where available; invitation to bounded external reviewers; MFA for sensitive staff; independently authorized officials without the same IdP; product cannot demand a single Microsoft tenant | D08, PERSONA-14 |
| CLAUSE-UX-02 | Recognition ≠ adoption; completeness is not an audit opinion; high source confidence does not make policy lawful; public-sector administrative terminology | D18, XC-HUMAN |
| CLAUSE-UX-03 | Institution determines legal basis, data classes, access/retention; Nzila is service operator; third-party source ownership visible; Indigenous data sovereignty is configuration/consent, not assumed by Canadian Azure region | D12, O10 |
| CLAUSE-UX-04 | Read-only invited expert may critique a fictional demonstration without becoming institutional approver or researcher of real subjects | PERSONA-14, O11, C3 vs C5 |
| CLAUSE-UX-05 | Historical truth rules | LIFE-05 |
| CLAUSE-UX-06 | Value is traceable continuity and reduced reconstruction time against a documented manual baseline; no promised savings without observations | D2, OCI-TR |
| CLAUSE-UX-07 | Capacity/latency across question/brief/export; intermittent integrations, stale sources, large archives; deny for missing data/authority is correct function | D27, T10 |

### 16.4 Ceiling §4 required canonical surfaces and executive proof

| ID | Surface / proof | Primary links |
|---|---|---|
| CLAUSE-SURF-CIVIC | Trusted public-service entry in present first-touch posture; authorized demo/workspace entrance; sponsor journey; tenant and mandate setup; provisioning; role-sensitive navigation; executive continuity command centre; durable change/exit | D22, XC-FIRSTTOUCH, C1 vs later demo gate |
| CLAUSE-SURF-CLEAR | Question/scope; operating context; source register; five-pillar evidence and confidence; four-tier review; disagreement and gaps; reviewer routing; draft/revise/accept/decline/defer; versioned human-reviewed brief; next-evidence requests | D14, D15, D18 |
| CLAUSE-SURF-SAGE | Tenant/workspace boundary; actor/mandate/grant authorization; provenance; review and decision objects; controlled disclosure/export; accountability chain; successor memory; audit/hold/retention/destruction; observability/restore/support; bilingual responsive UI | D08, D09, D25, D27, D23 |
| CLAUSE-EXEC-01 | Sponsor can answer why, on whose authority, against which evidence, at what resource commitment, what was done, what changed, what remains contested, who decides next, and what the successor inherits; absence explicit | REALITY-T, T06, ceiling §4 |

### 16.5 Release floors (ceiling §6)

| ID | Floor | Primary links | Current disposition |
|---|---|---|---|
| CLAUSE-FLOOR-SYN | Synthetic presentation floor: one coherent fictitious institution, authentic CIVIC UX, CLEAR question on five pillars, real SAGE workflows, valid human mandate, two contradictory authorized sources, denied restricted access, intervention/outcomes with honest uncertainty, human ratification, printable/exportable executive package, successor brief, accessible bilingual paths; labelled simulated | JRN-*, C3 | NOT_STARTED; private demo admission not granted by C1 |
| CLAUSE-FLOOR-PILOT | Controlled client pilot floor on production-equivalent infrastructure with actual allowed personnel, approved scope, client authority/consent, backups, alerting, audit/security refusal, accessible/bilingual UAT, explicit pilot GO | C5 | NOT_STARTED; separate grant |
| CLAUSE-FLOOR-CEILING | Complete ceiling: configurable multi-institution longitudinal use, complete persona/delegation lifecycle, adapter ecosystem, all CLEAR and SAGE executive packages, operational support, records portability, resilience; no speculative P5 or personnel surveillance | C6, D31 | NOT_STARTED; separate grant |

### 16.6 Roadmap milestones M0–M6

| ID | Milestone | Maps to |
|---|---|---|
| M0 | Decision freeze | C0 / Phase 0 |
| M1 | Platform SAGE proof | C2 / Phase 2 |
| M2 | Institutional kernel | Phase 3 / REALITY-R |
| M3 | Integrated CIVIC demo | Phase 5 and Phase 8; demo admission later than C1 |
| M4 | Production-equivalent acceptance | C4 / Phase 9 |
| M5 | Controlled first client | C5 / Phase 10 |
| M6 | Repeatable product | C6 / Phase 11 |

### 16.7 Ceiling §5 actor classes

| ID | Actor class | Primary links |
|---|---|---|
| CLAUSE-ACTOR-01 | Authorized actor | D10, A01 |
| CLAUSE-ACTOR-02 | Unauthorized same-tenant actor | D10, A02 |
| CLAUSE-ACTOR-03 | Wrong-tenant actor | D10, A09, O01 |
| CLAUSE-ACTOR-04 | Revoked/expired delegate | D10, A04, A08 |
| CLAUSE-ACTOR-05 | System identity | D10, A03, PERSONA-19 |
| CLAUSE-ACTOR-06 | Subject with restricted evidence | D10, A10, A12, D20 |

### 16.8 Ceiling §10 work packages L0–L7

Implementation remains `NOT_STARTED`. These packages may proceed in parallel after founder acceptance and C1 constitutional authorization. One owner integrates shared schema, identity, audit and method API changes.

| ID | Canonical source | Implementation owner | Acceptance condition | Current disposition |
|---|---|---|---|---|
| L0 | Ceiling §10 | OWNER / INT | Owner-accepted contract/ceiling, method source map, product information architecture, R/D/T and persona-action test specification | DESIGNED; C0 accepted |
| L1 | Ceiling §10 | LANE-A | SAGE runtime correctness, staging migration, identity/route fixes, deployed RLS and service proof | NOT_STARTED |
| L2 | Ceiling §10 | LANE-B | Institution-bound authority, attested provenance, contradiction and challenge model as a SAGE-owned domain extension; preserve CIVIC synthetic kernel and UE authority-model semantics as reference contracts, without direct cross-app runtime imports | NOT_STARTED |
| L3 | Ceiling §10 | LANE-C | CLEAR execution, human adoption, resource/commitment/outcome and executive packages | NOT_STARTED |
| L4 | Ceiling §10 | LANE-D | Authorized CIVIC app UX and multilingual/mobile accessibility | NOT_STARTED; product-shell machine block XC-MACHINE still in force |
| L5 | Ceiling §10 | LANE-E | Versioned institutional configuration/onboarding, integration references, succession/exit | NOT_STARTED |
| L6 | Ceiling §10 | LANE-F | Operational release gates, telemetry, incident, restore, notification, retention/destruction, support | NOT_STARTED |
| L7 | Ceiling §10 | LANE-G / LANE-H | Fictional tool demonstration, contractual client pilot boundary, UAT, service model and genuine client acceptance | NOT_STARTED; demo and client admission remain later gates |

### 16.9 Roadmap lane exits A–H

| ID | Canonical source | Exit condition | Current disposition |
|---|---|---|---|
| LANE-A | Roadmap §4 Lane A Exit A | Start-to-finish SAGE workspace creation, source registration, review, decision, export, recipient access, revocation and retention; live DB evidence; exact source SHA; no unclassified actor; no source-to-deployed false claims | NOT_STARTED |
| LANE-B | Roadmap §4 Lane B Exit B | R-GATE PASS: authority and provenance correct across two institution profiles, multiple capacities, conflicting evidence, expired/revoked mandate, legal hold and cross-tenant negative tests | NOT_STARTED |
| LANE-C | Roadmap §4 Lane C Exit C | T-GATE PASS: an executable, replayable synthetic professional-services example, including conflicting interpretations, missing actual spend, no causal assertion, review due and final institutional next action | NOT_STARTED |
| LANE-D | Roadmap §4 Lane D Exit D | A first-time authorized operator completes full demo on desktop and phone, keyboard-only and screen reader; no unauthorized links, broken scrolling, unreachable actions, untranslated or AI-style filler copy; G11 manual proof | NOT_STARTED |
| LANE-E | Roadmap §4 Lane E Exit E | D-GATE passes with two distinct fictional institutions in unchanged code; no unauthorized source copying; measurable duplicate-entry/time-to-brief compared with documented manual baseline; reversible configuration and useful export | NOT_STARTED |
| LANE-F | Roadmap §4 Lane F Exit F | All critical gates demonstrably cleared, realistic chaos scenarios, independent restore proof and incident timeline, correct runbooks, canary/rollback and named human operators | NOT_STARTED |
| LANE-G | Roadmap §4 Lane G Exit G | Buyer can see authentic product before external method critique; no fabricated outcomes or compliance guarantees; proposal and quote only after authorized commercial stage, from the OCI canonical price schedule | NOT_STARTED |
| LANE-H | Roadmap §4 Lane H Exit H | Golden journeys and denial matrix completely proven, no unresolved P0/P1 affecting pilot, no missing receipt for advertised capability, founder's scoped release decision | NOT_STARTED |

### 16.10 CLEAR canonical clauses

Source: `docs/public-service/clear-method-canonical.md`. CLEAR remains an evidence discipline. These rows do not add a CLEAR score.

| ID | Canonical source | Acceptance condition | Current disposition |
|---|---|---|---|
| CLEAR-CONF-01 | CLEAR §5 | High confidence: durable, corroborated, survives transition | LOCAL_PROVEN locally as a preserved confidence label in `clear-method.ts`; not a score. Not C3, not deployed. |
| CLEAR-CONF-02 | CLEAR §5 | Moderate confidence: real but partial; usable with stated caveats | LOCAL_PROVEN locally as a preserved confidence label in `clear-method.ts`; not a score. Not C3, not deployed. |
| CLEAR-CONF-03 | CLEAR §5 | Low confidence: weakly evidenced; attention, not a conclusion | LOCAL_PROVEN locally as a preserved confidence label in `clear-method.ts`; not a score. Not C3, not deployed. |
| CLEAR-CONF-04 | CLEAR §5 | Insufficient evidence: name the gap and the evidence needed | LOCAL_PROVEN locally as a preserved confidence label in `clear-method.ts`; not a score. Not C3, not deployed. |
| CLEAR-RUBRIC | CLEAR §13 | Confidence grounded in provenance, durability, corroboration, recency, completeness, decision relevance, and sensitivity | LOCAL_PROVEN locally. Pillar findings require the seven rubric dimensions. Not C3, not deployed. |
| CLEAR-TIER-1 | CLEAR §12 | Level 1 minimum package: institutional question, accountable owner, evidence source, confidence caveat; owner review sufficient | LOCAL_PROVEN locally. Level 1 minimum package and owner-review routing encoded. Not C3, not deployed. |
| CLEAR-TIER-2 | CLEAR §12 | Level 2 minimum package includes scope/exclusions, service/process owner, source register, confidence, uncertainty and next evidence | LOCAL_PROVEN locally. Level 2 minimum package encoded. Not C3, not deployed. |
| CLEAR-TIER-3 | CLEAR §12 | Level 3 minimum package includes authority/policy basis, privacy/ATIP screen, accessibility/official-language/GBA Plus screen where relevant, accountable-function review | LOCAL_PROVEN locally. Level 3 minimum package encoded. Not C3, not deployed. |
| CLEAR-TIER-4 | CLEAR §12 | Level 4 includes all Level 3 elements, executive sponsor, mandatory accountable-function involvement, automated-decision trigger screen, conservative interpretation | LOCAL_PROVEN locally. Level 4 minimum package and E11 escalation encoded. Not C3, not deployed. |
| CLEAR-FLOW | CLEAR §6 | Seven-step workflow from institutional question through human-reviewed brief and recorded uncertainty; humans decide | DESIGNED |
| CLEAR-OUT | CLEAR §§7 and 18 | Five named outputs and shared skeleton; every output framed for human review | DESIGNED |
| CLEAR-PRIV | CLEAR §14 | Minimization; identify personal information; flag PIA/privacy review; distinguish drafts from adopted outputs; maintain source register | DESIGNED |
| CLEAR-AI | CLEAR §15 | If automation supports decisions affecting rights, interests, benefits, access, eligibility, recourse or service outcomes, flag applicable automated-decision, privacy, legal, policy and AIA review | DESIGNED |
| CLEAR-INCL | CLEAR §16 | GBA Plus, accessibility, official languages, equity visibility, and Indigenous/reconciliation flags are traceability for human review; no automated equity findings | DESIGNED |
| CLEAR-OWN | CLEAR §19 | Department, agency, Crown, public body or accountable authority owns the conclusion; CLEAR outputs do not bind the institution | LOCAL_PROVEN locally. CLEAR questions set `departmentOwnsConclusion: true` and `bindsInstitution: false`. Not C3, not deployed. |

### 16.11 OCI method, delivery model, and product ladder clauses

| ID | Canonical source | Acceptance condition | Current disposition |
|---|---|---|---|
| OCI-PH-01 | `OCI_METHOD.md` §2 | Recognition remains phase 1; OCRA is the Recognition-phase instrument | LOCAL_PROVEN locally in K8 CanonicalMethod. Not C3, not deployed. |
| OCI-PH-02 | `OCI_METHOD.md` §2 | Mapping remains phase 2 | LOCAL_PROVEN locally in K8 CanonicalMethod. Not C3, not deployed. |
| OCI-PH-03 | `OCI_METHOD.md` §2 | Stabilization remains phase 3 | LOCAL_PROVEN locally in K8 CanonicalMethod. Not C3, not deployed. |
| OCI-PH-04 | `OCI_METHOD.md` §2 | Infrastructure remains phase 4; product activation maps here | LOCAL_PROVEN locally in K8 CanonicalMethod. Not C3, not deployed. |
| OCI-PH-05 | `OCI_METHOD.md` §2 / §6.5 | Intelligence remains phase 5; P5 not sold until canonical conditions hold | LOCAL_PROVEN locally in K8 CanonicalMethod as phase 5 with P5 unsold invariant. Not C6, not deployed. |
| OCI-VER | `OCI_METHOD.md` §11 | Method version 1.1 effective 2026-08-31; mid-engagement version changes do not apply unless the institution accepts them | LOCAL_PROVEN locally as K8 method-version pin 1.1. Mid-engagement change rule remains a delivery control, not deployed proof. |
| OCI-ART | `OCI_METHOD.md` §4 | Facilitator drafts; institution adopts or declines; a draft is not a finding until adopted | DESIGNED |
| OCI-REFUSE | `OCI_METHOD.md` §6.2 | Method refuses personnel adjudication, compensation inputs, replacing counsel/auditor/governance, ranked institutional comparisons, and work without written consent | DESIGNED |
| OCI-BOUND | `OCI_METHOD.md` §6.3 | Information boundary default is refuse for out-of-scope, privileged, and political material | DESIGNED |
| OCI-KILL-01 | `OCI_METHOD.md` §6.4 | Stop in writing if there is no named executive sponsor | DESIGNED |
| OCI-KILL-02 | `OCI_METHOD.md` §6.4 | Stop in writing during active adversarial process | DESIGNED |
| OCI-KILL-03 | `OCI_METHOD.md` §6.4 | Stop in writing if consent cannot be sustained | DESIGNED |
| DELIV-01 | `OCI_DELIVERY_MODEL.md` engagement constraints | One pilot per institution at any given time | DESIGNED |
| DELIV-02 | `OCI_DELIVERY_MODEL.md` engagement constraints | One sponsor per pilot | DESIGNED |
| DELIV-03 | `OCI_DELIVERY_MODEL.md` engagement constraints | Facilitator-to-institution ratio of one-to-one | DESIGNED |
| DELIV-WITNESS | `OCI_DELIVERY_MODEL.md` roles | Optional institutional witness observes and is not a decision-maker; not added as PERSONA-20 because D10 does not list this category | DESIGNED |
| LADDER-01 | `oci-product-ladder.md` | Self-serve tiers cannot claim Phase 3–5 outcomes | DESIGNED |
| LADDER-02 | `oci-product-ladder.md`; CANON | One price table, one owner; CCS-UDP-01 does not invent a CIVIC/SAGE price | DESIGNED |
| LADDER-03 | `oci-product-ladder.md` P5 | P5 opt-in, non-ranked, not sold until canonical conditions hold | DESIGNED |

### 16.12 Ceiling §8 unknowns, §13 reuse, roadmap exclusions and parity

| ID | Canonical source | Acceptance condition | Current disposition |
|---|---|---|---|
| CLAUSE-UNK-01 | Ceiling §8 | Capture and validation contracts exist for actual sponsor and mandate records, jurisdiction-specific legal requirements, PIA/records decisions, procurement process, source-system access, data location/custody acceptance, institutional reviewers and client UAT; values remain client-specific and are not invented | DESIGNED |
| CLAUSE-REUSE-01 | Ceiling §13 | New institutional production authority/provenance invariants are SAGE-owned within `packages/sage-core`; new shared generic package only after independently approved extraction with UE semantic parity | DESIGNED |
| CLAUSE-REUSE-02 | Ceiling §13 | `apps/union-eyes/lib/authority/ontology.ts` concepts may inform design; UE case/member/federation resource policies cannot govern CIVIC institutions; no live UE Step 1 changes | DESIGNED |
| CLAUSE-REUSE-03 | Ceiling §13 | `packages/institutional-governance-graph` is a read/projection substrate, not a mutation or attestation write path | DESIGNED |
| CLAUSE-PARITY-01 | Roadmap §11 | Every authorized action over a synthetic CIVIC fixture must be semantically comparable to the eventual SAGE implementation, with negative tests for changed source instrument, attacker-provided authority, conflicting source versions, absent observations, revoked mandates and human-only adopted decisions; no parity claim before those tests | DESIGNED |
| EXCL-01 | Roadmap §10 | First pilot excludes P5 network, market-wide benchmarking, individual monitoring/profiling, personnel performance scoring, legal/HR/ATIP/risk determinations, procurement approval engine, financial transaction processor, generative autonomous findings, speculative connector marketplace, case adjudication, continuous employee surveillance, customer-specific forks, unapproved real data, and legal/certification guarantees | DESIGNED |
| OPS-06 | Roadmap §7 | 100% of top-tier cross-tenant and wrong-mandate adversarial paths refuse with no data disclosure | DESIGNED |
| OPS-07 | Roadmap §7 | Every client-exported decision-grade assertion is linked to an authorized verifiable source/attestation or clearly identified as interpretation, contested, missing or derived | DESIGNED |
| OPS-08 | Roadmap §7 | Zero unresolved security, privacy, mandate, backup, destructive-record, tenant-boundary or external disclosure critical blockers at pilot GO | DESIGNED |

### 16.13 Adversarial §2 constitutional design challenges

| ID | Challenge | Decision retained | Primary links |
|---|---|---|---|
| CLAUSE-CHAL-01 | CIVIC public front door vs software product | Leave first-touch brief as governed; separately authorized product demonstration; no live CIVIC route while `authorized = false` | C01, XC-FIRSTTOUCH, XC-MACHINE |
| CLAUSE-CHAL-02 | SAGE implemented vs future-only prose | Direction document remains canon for purpose; source inventory and deployed evidence determine implementation truth | C02, C08 |
| CLAUSE-CHAL-03 | Shared authority vs UE fragility | Preserve UE kernel under its owner; SAGE extends with neutral contracts; frozen CIVIC kernel is never live by bypass | C03, XC-KERNEL, XC-UE |
| CLAUSE-CHAL-04 | Government entity vs tenant hierarchy | Contracting institution is security root; merging institutions keep distinct origin until documented transfer | D07, JRN-R01 |
| CLAUSE-CHAL-05 | OCI score vs CLEAR no scoring | OCI/OCRA numeric assessment remains where already authorized; CLEAR adds no independent score, certification, leaderboard or synthetic endorsement | D14, E12, XC-NOSCORE |
| CLAUSE-CHAL-06 | Public-institution procurement and licensing | Canonical OCI ladder and buyer scope mapping; no SAGE-only or CIVIC per-seat fee | D05, C04, COM-01 |
| CLAUSE-CHAL-07 | Consultant/firm partner conflict | Time-limited purpose grants and conflict declarations; partners never see restricted evidence or approve institutional decisions merely by being paid by Nzila | O12, PERSONA-14 |

### 16.14 C1 three-way distinction

| ID | Canonical source | Acceptance condition | Current disposition |
|---|---|---|---|
| C1-DEV | C1 owner grant §1 | Protected-shell development granted under fictional/synthetic bounds | OWNER_ACCEPTED development grant; machine block XC-MACHINE remains |
| C1-DEMO | C1 owner grant §1 | Private fictional demonstration not yet admitted | NOT_STARTED; later gate |
| C1-REL | C1 owner grant §1 | Product release not granted; CIVIC public launch and SAGE external launch remain `NO_GO` | NOT_STARTED; later gate |

---

## 17. Independent completeness challenge

The independent challenge is recorded in `CCS_UDP_01_COMPLETENESS_CHALLENGE_2026-12-24.md`. The first drafting pass claimed complete source-ID coverage. That claim was false: L0–L7 were unregistered, several D/K rows had collapsed source clauses, the product-shell machine block was not recorded, and CLEAR/OCI/C1 clause obligations were incomplete.

This register was updated to close those source-grounded gaps. It does not invent personas, journeys, gates, or product scope.

### 17.1 ID presence check after gap closure

| Family | Source IDs | Present in this register |
|---|---|---|
| D01–D34 | D01–D34 | yes, all 34, with previously collapsed clauses restored |
| C01–C08 | C01–C08 | yes, all 8 |
| K1–K8 | K1–K8 | yes, all 8, with design-schema fields restored |
| A01–A14 / E01–E12 / T01–T10 / O01–O12 | 48 | yes, 48 |
| G1–G15 | G1–G15 | yes, 15 |
| B-001–B-005 | B-001–B-005 | yes, 5 |
| Personas | 19 D10 names | yes, PERSONA-01–19 |
| Journeys | P01, S01, R01, professional-services | yes, JRN-P01, JRN-S01, JRN-R01, JRN-PS01 |
| Realities | R, D, T | yes, REALITY-R/D/T plus R1–R4, D1–D4, T1–T3 |
| Stages | C0–C6 | yes, with explicit C2 disposition |
| Work packages | L0–L7 | yes, all 8 |
| Lanes | A–H exits | yes, LANE-A–LANE-H |
| Milestones | M0–M6 | yes, all 7 |

Adversarial source count is 48. Register count is 48. D10 persona count is 19.

### 17.2 Source obligations searched and disposition

| Obligation | Result |
|---|---|
| D01–D34 including restored multi-clause decisions | Found and registered |
| C01–C08 | Found and registered |
| K1–K8 including K8 clauses and schema fields | Found and registered |
| 48 A/E/T/O | Found and registered |
| G1–G15, B-001–B-005 | Found and registered |
| 19 personas | Found in D10 and registered |
| Four journeys | Found and registered; fourth journey is professional-services `SYN-PS-001` |
| R/D/T and C0–C6 | Found and registered |
| L0–L7, lanes A–H, M0–M6, X01–X08 | Found and registered |
| OCI invariant groups | Found in Phase 0 OCI register and registered |
| CLEAR confidence, rubric, tiers, workflow, outputs, privacy, AI trigger, inclusion, department ownership | Found and registered as CLEAR-* |
| OCI phases, version, artefacts, refusals, information boundary, kill criteria | Found and registered |
| Delivery-model constraints and institutional witness | Found and registered; witness not added as PERSONA-20 |
| Product ladder self-serve limit, sole price owner, P5 unsold | Found and registered |
| Lifecycle, ops, commercial ladder, a11y, bilingual, exit | Found and registered |
| Cross-cutting no-score, human adoption, fictional data, `FICTIONAL_SYNTHETIC_ONLY`, UE isolation, frozen kernel, first-touch, product-shell machine block | Found and registered |
| Ceiling §5 actions, actor classes, and high-risk cases | Found and registered as clause aliases |
| Adversarial §2 and §7 | Found and registered as clause aliases |
| Ceiling §8 unknown-capture contracts; §13 reuse dispositions | Found and registered |
| Roadmap §7 remaining thresholds; §10 exclusions; §11 parity obligation | Found and registered |
| ICM canonical file cited by the governing CCS/OCI files | **Not found.** Recorded as an uncited mandate term, not as a missing CCS source ID. |
| OCI “institutional witness” | Found in `OCI_DELIVERY_MODEL.md`; not in D10 19-list; recorded as adjacent |

### 17.3 Created IDs and grounding

| Created ID | Grounding |
|---|---|
| PERSONA-01–19 | Ceiling D10 ordered list |
| JRN-P01, JRN-S01, JRN-R01 | Adversarial §1 named cases |
| JRN-PS01 | Adversarial §1 fourth journey; three-reality report SYN-PS-001 |
| REALITY-R, REALITY-D, REALITY-T | Ceiling §7 |
| OCI-MB, OCI-DL, OCI-CR, OCI-SU, OCI-WF, OCI-TR, OCI-EI | Phase 0 OCI register invariant groups |
| LIFE-01–05 | D04, D25, D28, OCI method deferral, adversarial §7 historical truth |
| OPS-01–08 | D27, roadmap §7, B-005, O05, O06 |
| COM-01–08 | D05, D21, D27, D31, D32, ladder, K6 |
| A11Y-01, BIL-01 | D23, O07, O08 |
| EXIT-01, EXIT-02 | D25, D28, K7, A14, OCI delivery-model exit |
| XC-NOSCORE, XC-HUMAN, XC-FICTION, XC-DATA, XC-UE, XC-KERNEL, XC-FIRSTTOUCH, XC-MACHINE | D14, D18, C1 data boundary, D29/D30, kernel freeze, C01, C1 grant / doctrine amendment proposal |
| CLAUSE-ACT-01–23, CLAUSE-ACTOR-01–06, CLAUSE-HR-01–15 | Ceiling §5 |
| CLAUSE-UX-01–07, CLAUSE-CHAL-01–07 | Adversarial §§7 and 2 |
| CLAUSE-SURF-*, CLAUSE-EXEC-01, CLAUSE-FLOOR-* | Ceiling §§4 and 6 |
| CLAUSE-UNK-01, CLAUSE-REUSE-01–03, CLAUSE-PARITY-01, EXCL-01 | Ceiling §§8 and 13; roadmap §§10 and 11 |
| CLEAR-*, OCI-PH-*, OCI-VER, OCI-ART, OCI-REFUSE, OCI-BOUND, OCI-KILL-*, DELIV-*, LADDER-* | CLEAR canonical; OCI method; delivery model; product ladder |
| C1-DEV, C1-DEMO, C1-REL | C1 owner grant three-way distinction |
| LANE-A–LANE-H | Roadmap §4 lane exits |
| M0–M6 | Roadmap §2 source milestone IDs, reused |

No created ID introduces a persona, scenario, gate, or journey absent from source.

### 17.4 Remaining items that are not missing source IDs

- C1 owner grant is recorded as `ACCEPT_C1_AS_SCOPED`. Machine doctrine remains `authorized = false`. Scoped `c1ProductShell` is implemented. Product-shell UI is not started.
- Historical SAGE PASS gates are not re-proven on the current SHA.
- ICM has no located canonical repository file.
- Implementation remains `NOT_STARTED`. No requirement is claimed `IMPLEMENTED` or `PROVEN`.

### 17.5 Freeze disposition

**Register status: `FROZEN_INITIAL_REGISTER`.**

The independent re-challenge recorded in `CCS_UDP_01_COMPLETENESS_CHALLENGE_2026-12-24.md` found complete source coverage with no unexplained omission after the first-pass gaps were closed. Implementation remains `NOT_STARTED`. No requirement is claimed `IMPLEMENTED` or `PROVEN`. This freeze does not mean implementation is done, does not grant C2–C6, and does not lift the product-shell machine block.

---

## 18. What this register does not do

- Does not amend `governance/foundations/civic-oci-doctrine.contract.json`
- Does not set `runtimeAuthorization.authorized` to true
- Does not edit `apps/civic/src/kernel.ts` or `apps/union-eyes`
- Does not execute A/E/T/O tests
- Does not close B-001–B-005 or change historical G1–G15
- Does not grant C4, C5, C6, demo admission, client admission, or public launch
- Does not merge OCI PRs #6–#25
- Does not commit, push, deploy, or change Azure/DNS
