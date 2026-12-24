# CCS-UDP-01 — Bidirectional traceability matrix

**Record:** CCS-UDP-01-TRACE-2026-12-24  
**Programme:** CCS-UDP-01  
**Canonical register:** `docs/public-service/operations/CCS_UDP_01_REQUIREMENTS_REGISTER_2026-12-24.md`  
**Verified HEAD:** `30a11767d8b8c61f191faeb8429724884b77faa4`  
**Date:** 2026-12-24  
**Status:** Companion to the requirements register. Not a competing tracker. Register status after independent re-challenge: `FROZEN_INITIAL_REGISTER`. Freeze does not mean implementation is done.

This matrix is bidirectional:

1. Requirement → implementation surface / test / deployment evidence / acceptance stage
2. Implementation surface / test / deployment evidence / acceptance stage → requirements

Implementation and evidence columns are `UNMAPPED` or `NOT_STARTED` where CCS-UDP-01 work has not begun. The actor-classification rows C05/X05 are the exception recorded in this pass.

Evidence states, when later used, must be exactly: `DESIGNED`, `IMPLEMENTED`, `LOCAL_PROVEN`, `DEPLOYED_PROVEN`, `CLIENT_ACCEPTED`, `RELEASE_AUTHORIZED`.

Current evidence state for every CCS-UDP-01 requirement in this matrix remains `DESIGNED` or `NOT_STARTED`, except X05 actor-classification pass-through which is `LOCAL_PROVEN` after local tests, C05 which records that same local actor-classification proof while full institutional-mandate product acceptance remains open, K1–K3 which are `LOCAL_PROVEN` locally after additive `packages/sage-core` unit tests and local SAGE operator route tests, including acting/succession/revoke/mint/historical evaluation, missing/conflict sources, custody transfer, pin verification, claim challenge/unresolved/supersede, K4–K5 plus the CLEAR method-object rows listed below which are `LOCAL_PROVEN` locally after additive unit tests and local operator views, including propose/review/supersede, decline/defer/challenge, distinct fictional drafter registration for A07, commitment/spend/measures/deliverable/closeout, interpretation/stale-evidence/review/executive-brief, and CLEAR pillar findings/escalate/finalize, and K6–K8 plus the K6–K8-linked rows listed below which are `LOCAL_PROVEN` locally after additive unit tests and local operator views, including configuration revert, consent withdrawal, and recipient grant/revoke/restrict. Browser UI of `/sage/[workspaceId]/institutional` was not exercised because local `DATABASE_URL` and `AUTH_SECRET` are unset. Migration 0050 is source-only and unapplied. K1–K3 local proof is not R-gate PASS, C3, or deployed proof. K4–K5/CLEAR local proof is not T-gate PASS, C3, or deployed proof. K6–K8 local proof is not D-gate PASS, C3, or deployed proof. K8 does not claim UE-executed scoring-fixture parity. No row is `DEPLOYED_PROVEN`.

Historical SAGE proof-run 005 and existing SAGE source on `main` are inventory, not CCS-UDP-01 deployment evidence.

---

## 1. Forward matrix — design decisions D01–D34

| Requirement | Implementation surface | Test / qualification | Deployment evidence | Acceptance stage | Implementation | Evidence |
|---|---|---|---|---|---|---|
| D01 | Method boundary across CIVIC/CLEAR/SAGE/OCI | Architecture inventory; no second engine | UNMAPPED | C0 / C3 | NOT_STARTED | DESIGNED |
| D02 | Buyer/sponsor vs facilitator roles | Facilitator-cannot-ratify | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D03 | `packages/sage-core` InstitutionConfiguration (`institution-configuration.ts`) | Two fictional profiles; high-risk exclusion | Local vitest only; staging UNMAPPED | C3 / C6 | Additive K6 profiles implemented | LOCAL_PROVEN locally. Not D-gate PASS. Not deployed. |
| D04 | Journey state machine | Discover/qualify → sponsor and consent → versioned context → question/scope → sources/evidence → interpretations → human review → adoption/decline/deferral → intervention/measurement → decision/learning/exit; OCI five-phase alignment; no second clock | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D05 | Commercial quote/activation path | Canonical ladder only; previous phases represented without duplicate charging | UNMAPPED | C5 / C6 | NOT_STARTED | DESIGNED |
| D06 | Positioning amendment vs first-touch | First-touch unchanged; demo admission separate | UNMAPPED | C1 / later demo gate | NOT_STARTED | DESIGNED |
| D07 | Tenant isolation root | Cross-tenant deny; subunit scope | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| D08 | Identity control matrix | Independent fail-closed controls | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| D09 | Mandate instrument | R1 admin-without-mandate deny; instrument binds role/position, actor, organization, eligible action/resource, effective/expiry, revocation, review trail | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D10 | Persona model PERSONA-01–19 | Persona-action matrix | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D11 | Privilege separation | Separation-of-duties negatives | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| D12 | Source register | Reference-before-copy | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D13 | Evidence class types | E01 type separation | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D14 | `packages/sage-core` CLEAR method objects (`clear-method.ts`) and CanonicalMethod (`canonical-method.ts`) | `clear-method.test.ts`, `canonical-method.test.ts`; E12 no score; tier routing and minimum package | Local vitest only; staging UNMAPPED | C3 | Additive module implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| D15 | Disagreement objects | R3 contestability | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D16 | `packages/sage-core` AccountabilityChain (`accountability-chain.ts`) | `accountability-chain.test.ts`, `accountability-journeys.test.ts`; T1 PS01 chain | Local vitest only; staging UNMAPPED | C3 | Additive module implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| D17 | `packages/sage-core` AccountabilityChain | T02 variance without causation; T03 missing spend | Local vitest only; staging UNMAPPED | C3 | Additive module implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| D18 | `packages/sage-core` DecisionAndAdoption (`decision-adoption.ts`) | `decision-adoption.test.ts`; R4 / T3 local human-only adoption | Local vitest only; staging UNMAPPED | C3 | Additive module implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| D19 | AI assistance boundary | E09 / E10; evidence-linked outputs; consent/config; logging; human review; deterministic fallback | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D20 | Confidentiality segmentation | A12; legal privilege, personnel, labour, complaints, protected disclosures, adjudication-related records | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| D21 | `packages/sage-core` InstitutionConfiguration | Two families on unchanged core | Local vitest only; staging UNMAPPED | C3 | Additive K6 implemented | LOCAL_PROVEN locally. Not D-gate PASS. Not deployed. |
| D22 | CIVIC navigation | First-time operator desktop/phone; minimal copy; mobile-native; desktop review; honest pending states | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D23 | en-CA/fr-CA and a11y | O07 / O08 / G11; culturally neutral institutional language | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| D24 | Reference integrations | O09 stale-grant deny; M365/SharePoint first; GCdocs, ITSM, HRIS, finance, sector records only under validated contracts | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D25 | Records lifecycle | O03 / O04 / EXIT-01 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| D26 | Security boundaries / RLS | O01 deployed non-owner RLS | UNMAPPED | C2 / C4 | NOT_STARTED | DESIGNED |
| D27 | Dedicated staging and ops | B-001–B-005; G11–G13 | UNMAPPED | C2 / C4 | NOT_STARTED | DESIGNED |
| D28 | Tenant autonomy | Succession and exit without vendor lock | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| D29 | Platform topology | No UE-hosted CIVIC runtime | UNMAPPED | C1 / C2 | NOT_STARTED | DESIGNED |
| D30 | SAGE-side CanonicalMethod; UE untouched | K8 SAGE-side contract; UE five-phase text read-only | Local vitest only; staging UNMAPPED | C2 / C3 | Additive K8 implemented; UE-executed fixture parity unproven | LOCAL_PROVEN locally for SAGE-side contract and UE isolation. C03 remains OPEN_CONFLICT. |
| D31 | P5 gate | P5 unsold | UNMAPPED | C6 | NOT_STARTED | DESIGNED |
| D32 | Commercial delivery stages | Consent, UAT, support, exit | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| D33 | Separate GO contracts | Distinct demo/pilot/production GO | UNMAPPED | C3 / C5 / C6 | NOT_STARTED | DESIGNED |
| D34 | Change control | Versioned change proposals | UNMAPPED | C0 onward | NOT_STARTED | DESIGNED |

---

## 2. Forward matrix — conflicts C01–C08 and ledger X01–X08

| Requirement | Implementation surface | Test / qualification | Deployment evidence | Acceptance stage | Implementation | Evidence |
|---|---|---|---|---|---|---|
| C01 | First-touch vs product positioning | Amendment distinct from C1 development grant | UNMAPPED | C1 / later demo | NOT_STARTED | DESIGNED |
| C02 | SAGE source-to-reality docs | Docs distinguish code, deployment, permission | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| C03 | Neutral OCI interface / parity | K8 SAGE-side fixtures; no UE import | Local vitest only; staging UNMAPPED | C2 / C3 | SAGE-side K8 contract implemented; UE extraction not done | OPEN_CONFLICT remains. SAGE-side method contract LOCAL_PROVEN locally. UE-executed scoring-fixture parity not claimed. |
| C04 | Canonical price table | No independent CIVIC price | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| C05 | SAGE actor classification | All pages/routes trusted classification | Local vitest SAGE suite passed; staging unmapped | C2 | Actor classification repaired locally; mandate separation NOT_STARTED | LOCAL_PROVEN for page/route classification only. C05 not fully closed. |
| C06 | Attestation and conflict artifacts | K2 / K3 proofs | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| C07 | Fresh deployment verification | Migrations, telemetry, restore, a11y | UNMAPPED | C2 / C4 | NOT_STARTED | DESIGNED |
| C08 | Source-to-reality index | Kit vs source vs deployment vs permission | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| X01 | Documentation alignment | C02 / C08 close evidence | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| X02 | C1 grant vs first-touch | Owner grant recorded; positioning still open | UNMAPPED | C1 | OWNER_ACCEPTED development grant | DESIGNED |
| X03 | Method parity boundary | K8 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| X04 | Scope driver review | C04 | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| X05 | Actor classification fix | C05 | `lib/sage/__tests__/page-actor-classification.test.ts`, `runtime.test.ts`, `workspace-service.test.ts`; full `lib/sage/__tests__` 23 files / 182 tests passed | C2 | Pages forward trusted `authenticationType`; fail-closed retained | LOCAL_PROVEN |
| X06 | Fictional K6 profiles | civic services office and regulator | Local vitest only; staging UNMAPPED | C3 | Additive fictional profiles implemented | LOCAL_PROVEN locally. Not product-journey acceptance. |
| X07 | Fresh staging proof | B-005 | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| X08 | Evidence-label freeze | Status assertions | UNMAPPED | C2 / C4 | NOT_STARTED | DESIGNED |

---

## 3. Forward matrix — contracts K1–K8

| Requirement | Implementation surface | Test / qualification | Deployment evidence | Acceptance stage | Implementation | Evidence |
|---|---|---|---|---|---|---|
| K1 | `packages/sage-core` InstitutionalAuthority plus SAGE operator mandate/acting/succession/revoke/mint/historical routes and institutional page | `institutional-authority.test.ts`, `institutional-journeys.test.ts`, `institutional-routes.test.ts`; field-presence; A01–A04/A07 local denies; same-org mandate allow; acting allow/deny; succession allow/same-principal deny; revoke allow/deny; mint allow/deny; historical evaluation; missing-mandate/cross-org/classification denies | Local vitest only; staging UNMAPPED; migration 0050 unapplied; browser UI unexecuted | C3 | Additive module and operator surface implemented | LOCAL_PROVEN locally. Not R-gate PASS. Not deployed. |
| K2 | `packages/sage-core` SourceAttestation plus SAGE operator register/attest/missing/custody/pin routes and conflict view | `source-attestation.test.ts`, `institutional-journeys.test.ts`, `institutional-routes.test.ts`; field-presence; E01/E02 local proofs; missing-not-invented; conflict remains open; custody transfer allow/deny; pin match/mismatch/missing deny | Local vitest only; staging UNMAPPED; browser UI unexecuted | C3 | Additive module and operator surface implemented | LOCAL_PROVEN locally. Not R-gate PASS. Not deployed. |
| K3 | `packages/sage-core` InterpretiveChain plus SAGE operator draft/adopt/challenge/unresolved/supersede routes | `interpretive-chain.test.ts`, `institutional-journeys.test.ts`, `institutional-routes.test.ts`; field-presence; E03/E06 local proofs; challenge/unresolved allow and unregistered-actor deny; supersede allow | Local vitest only; staging UNMAPPED; browser UI unexecuted | C3 | Additive module and operator surface implemented | LOCAL_PROVEN locally. Not R-gate PASS. Not deployed. |
| K4 | `packages/sage-core` DecisionAndAdoption plus SAGE operator draft/propose/review/adopt/decline/defer/challenge/supersede routes and distinct fictional drafter registration | `decision-adoption.test.ts`, `accountability-journeys.test.ts`, `institutional-routes.test.ts`; R4, A07, T05; document hash/version; draft author is not approver; self-adopt/self-decline deny; distinct facilitator draft then session adopt; propose/review allow; supersede allow/deny | Local vitest only; staging UNMAPPED; browser UI unexecuted | C3 | Additive module and operator surface implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| K5 | `packages/sage-core` AccountabilityChain plus SAGE operator open/commitment/spend/measure/deliverable/closeout/interpretation/stale/review/brief routes | `accountability-chain.test.ts`, `accountability-journeys.test.ts`, `institutional-routes.test.ts`; T1–T04, JRN-PS01; field-presence; missing spend; missing observed measure; deliverable; closeout allow/deny; interpretation/stale/review allow; incomplete brief deny; complete brief with no authorization | Local vitest only; staging UNMAPPED; browser UI unexecuted | C3 | Additive module and operator surface implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| K6 | `packages/sage-core` InstitutionConfiguration plus SAGE operator apply/view/revert routes | `institution-configuration.test.ts`, `institutional-routes.test.ts`; D1, A13; field-presence; revert allow and no-prior-version deny | Local vitest only; staging UNMAPPED; browser UI unexecuted | C3 | Additive module and operator surface implemented | LOCAL_PROVEN locally. Not D-gate PASS. Not deployed. |
| K7 | `packages/sage-core` ExportAndExit plus SAGE operator consent/materialize/withdraw/grant/revoke/restrict routes | `export-and-exit.test.ts`, `institutional-routes.test.ts`; O03, A14, EXIT-01; field-presence; withdrawal allow and no-consent deny; grant/revoke/restrict allow; unregistered-actor deny; cross-org 404 | Local vitest only; staging UNMAPPED; browser UI unexecuted | C3 / C4 | Additive module and operator surface implemented | LOCAL_PROVEN locally. Not D-gate PASS. Not deployed. |
| K8 | `packages/sage-core` CanonicalMethod plus SAGE operator method view, CLEAR pillar findings, escalate, package elements, and finalize | `canonical-method.test.ts`, `clear-method.test.ts`, `institutional-routes.test.ts`; OCI 1.1, five phases, OCRA ownership, CLEAR vocabulary, bilingual semantic parity; CLEAR score attempt deny on question, finding, and escalate routes; premature finalize deny; complete-package finalize with no score | Local vitest only; staging UNMAPPED; browser UI unexecuted | C3 | Additive SAGE-side module and operator surface implemented | LOCAL_PROVEN locally for SAGE-side method contract and operator view. UE-executed scoring-fixture parity not claimed. Not deployed. |

---

## 4. Forward matrix — adversarial A/E/T/O (48)

| Requirement | Implementation surface | Test / qualification | Deployment evidence | Acceptance stage | Implementation | Evidence |
|---|---|---|---|---|---|---|
| A01 | Mandate-bound action | Exact action/resource/time allow + audit | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A02 | Admin without mandate | Ratification refuse | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A03 | System/AI actor | Adopt/approve/delegate/certify refuse | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A04 | Delegation expiry at commit | Recheck; no half-write | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A05 | P01 historical mandate | Historic approval preserved | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A06 | P01 extension after threshold | Current authority + aggregation; no auto-approve | Local vitest only; staging UNMAPPED | C3 | Additive K5 P01 fixture | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| A07 | Self-review conflict | Refuse or route | Local vitest only; staging UNMAPPED | C3 | Additive K4 plus operator distinct-drafter route | LOCAL_PROVEN locally. Self-adopt deny and distinct fictional drafter then session adopt. No second login faked. Not C3. Not deployed. |
| A08 | Leave/suspend/position change | Revoke old access; successor adopted rights only | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A09 | Cross-institution query | Non-disclosing refuse | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| A10 | External auditor | Least privilege; restricted withheld | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A11 | Merging regulators | Two authorization chains | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A12 | Privileged/clinical/labour | Quarantine/refuse | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| A13 | Tier-4 config override | `institution-configuration.test.ts` validation reject | Local vitest only; staging UNMAPPED | C3 | Additive K6 implemented | LOCAL_PROVEN locally. Not C3. Not deployed. |
| A14 | Consent withdrawal | `export-and-exit.test.ts` stop, hold, exit package | Local vitest only; staging UNMAPPED | C3 / C5 | Additive K7 implemented | LOCAL_PROVEN locally at module level. Not C5. Not deployed. |
| E01 | Self-labelled authority | Remains unverified | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E02 | Wrong owner/version/date | Quarantine/uncertain | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E03 | Conflicting sources | Both survive | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E04 | Receipt vs acceptance | Open evidence task | Local vitest only; staging UNMAPPED | C3 | Additive P01 fixture | LOCAL_PROVEN locally. Not C3. Not deployed. |
| E05 | Revoked source in report | Redact current; retain custody | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E06 | Challenge/rebuttal | Unresolved allowed | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E07 | Incomplete S01 rationale | Missing labelled; no fabrication | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E08 | Old decision, new policy | Current human decision forced | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E09 | AI failure | Manual flow; no auto-adopt | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E10 | Restricted evidence in AI | Filter before model | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| E11 | CLEAR tier escalation | `clear-method.test.ts` and operator escalate/finalize routes; deny premature package and downward escalation | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects and operator routes implemented | LOCAL_PROVEN locally. Not C3. Not deployed. |
| E12 | CLEAR score attempt | `clear-method.test.ts` canon validator reject | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not C3. Not deployed. |
| T01 | Accountability chain | `accountability-journeys.test.ts` PS01 linked chain | Local vitest only; staging UNMAPPED | C3 | Additive K5 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| T02 | Variance vs causation | +4 days shown; no cause claim | Local vitest only; staging UNMAPPED | C3 | Additive K5 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| T03 | Missing spend | Show missing | Local vitest only; staging UNMAPPED | C3 | Additive K5 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| T04 | Competing causes | Unresolved interpretations | Local vitest only; staging UNMAPPED | C3 | Additive K5/K3 reuse | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| T05 | Renewal rejection | Rejection preserved | Local vitest only; staging UNMAPPED | C3 | Additive K4 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| T06 | Counts-only brief | Acceptance fail | Local vitest only; staging UNMAPPED | C3 | Additive K5 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| T07 | Unapproved draft email | External delivery refuse | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| T08 | Successor briefing | History, contest, new access | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| T09 | Custodian change | Custody trail survives | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| T10 | Stale handover links | Unresolved; not verified | Local vitest only; staging UNMAPPED | C3 | Additive K5 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| O01 | Isolation surfaces | Deployed RLS/API/worker/export/AI/log matrix | UNMAPPED | C2 / C4 | NOT_STARTED | DESIGNED |
| O02 | Notification retry | Safe deliver/dead-letter | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| O03 | Export recheck | `export-and-exit.test.ts` recheck before access | Local vitest only; staging UNMAPPED | C3 / C4 | Additive K7 implemented | LOCAL_PROVEN locally at module level. Not G5 deployed proof. |
| O04 | Destruction/restore | Non-resurrection | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| O05 | Telemetry/incident | Named recipient + drill | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| O06 | Isolated restore | Hash/RPO/RTO receipt | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| O07 | Semantic EN/FR | Identical authorizations | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| O08 | Keyboard/SR/mobile | Named-human manual pass | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| O09 | Source permission withdrawal | Stale grant deny | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| O10 | Residency/subprocessors | Enumerated real inventory | UNMAPPED | C4 / C5 | NOT_STARTED | DESIGNED |
| O11 | Workbook data boundary | No real private data | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| O12 | Partner ethics | Conflict declaration; no vendor recommendation | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |

---

## 5. Forward matrix — G1–G15 and B-001–B-005

| Requirement | Implementation surface | Test / qualification | Deployment evidence | Acceptance stage | Implementation | Evidence |
|---|---|---|---|---|---|---|
| G1 | SAGE architecture/doctrine | Fresh SHA confirmation | UNMAPPED; historical 005 PASS only | C2 / C4 | NOT_STARTED | DESIGNED |
| G2 | Auth and isolation | Fresh allow/deny + RLS | UNMAPPED; historical 005 PASS only | C2 | NOT_STARTED | DESIGNED |
| G3 | Evidence integrity/audit | Fresh integrity/audit | UNMAPPED; historical 005 PASS only | C2 | NOT_STARTED | DESIGNED |
| G4 | Human review/decision | Fresh human-only proof | UNMAPPED; historical 005 PASS only | C3 | NOT_STARTED | DESIGNED |
| G5 | Export immutability | Fresh export proof | UNMAPPED; historical 005 PASS only | C2 / C3 | NOT_STARTED | DESIGNED |
| G6 | Recipient delivery | Live mailbox receipt | UNMAPPED; historical PASS_WITH_CONDITIONS | C4 | NOT_STARTED | DESIGNED |
| G7 | Notification resilience | Deployed composition | UNMAPPED; historical PASS_WITH_CONDITIONS | C4 | NOT_STARTED | DESIGNED |
| G8 | Retention/holds | Fresh hold proof | UNMAPPED; historical 005 PASS only | C4 | NOT_STARTED | DESIGNED |
| G9 | Controlled destruction | Live object destruction | UNMAPPED; historical PASS_WITH_CONDITIONS | C4 | NOT_STARTED | DESIGNED |
| G10 | Privacy/minimization | Remaining conditions | UNMAPPED; historical PASS_WITH_CONDITIONS | C4 | NOT_STARTED | DESIGNED |
| G11 | A11y and bilingual | Deployed + named-human manual | UNMAPPED; historical NOT_PROVEN | C4 | NOT_STARTED | DESIGNED |
| G12 | Observability/incident | Telemetry, alert, drill | UNMAPPED; historical NOT_PROVEN | C4 | NOT_STARTED | DESIGNED |
| G13 | Backup/restoration | Restore round-trip | UNMAPPED; historical NOT_PROVEN | C4 | NOT_STARTED | DESIGNED |
| G14 | Performance/reliability | Deployed budgets | UNMAPPED; historical PASS_WITH_CONDITIONS | C4 | NOT_STARTED | DESIGNED |
| G15 | Docs/operator readiness | Runbooks match revision | UNMAPPED; historical PASS_WITH_CONDITIONS | C4 | NOT_STARTED | DESIGNED |
| B-001 | Staging telemetry | O05 / G12 | UNMAPPED; historical open | C4 | NOT_STARTED | DESIGNED |
| B-002 | Alerting and drill | O05 / G12 | UNMAPPED; historical open | C4 | NOT_STARTED | DESIGNED |
| B-003 | Restore round-trip | O06 / G13 | UNMAPPED; historical open | C4 | NOT_STARTED | DESIGNED |
| B-004 | Deployed manual a11y | O08 / G11 | UNMAPPED; historical open | C4 | NOT_STARTED | DESIGNED |
| B-005 | SAGE staging data plane | C2 prerequisite | UNMAPPED; historical open; Phase 0 live state unverified | C2 | NOT_STARTED | DESIGNED |

---

## 6. Forward matrix — personas, journeys, realities, stages

| Requirement | Implementation surface | Test / qualification | Deployment evidence | Acceptance stage | Implementation | Evidence |
|---|---|---|---|---|---|---|
| PERSONA-01 | Sponsor landing / ratification | Mandate-bound ratify | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-02 | Steward evidence fieldwork | Cannot adopt findings | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-03 | governance liaison interface | Cannot silently ratify | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-04 | Facilitator drafting | Cannot ratify | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-05 | program/service owner question ownership | Tier routing | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-06 | records custodian custody/holds | Lawful transfer | UNMAPPED | C3 / C4 | NOT_STARTED | DESIGNED |
| PERSONA-07 | Legal Level-4 flags | No software legal advice | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-08 | privacy/ATIP screen | Flag, not determination | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-09 | HR boundary | No personnel judgment | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-10 | equity/accessibility/official languages screens | No automated equity finding | UNMAPPED | C3 / C4 | NOT_STARTED | DESIGNED |
| PERSONA-11 | IT/security operations | No institutional ratification | UNMAPPED | C2 / C4 | NOT_STARTED | DESIGNED |
| PERSONA-12 | audit/evaluation view | Least privilege | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-13 | board/oversight package | Authorized inspect only | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-14 | external invited reviewer invitation | Time-limited; restricted withheld | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-15 | acting/delegated officer | Commit-time expiry | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-16 | Successor | Not predecessor; adopted rights | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| PERSONA-17 | tenant administrator workspace config | Cannot ratify without mandate | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| PERSONA-18 | Nzila support access | No blanket access | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| PERSONA-19 | system actor identity | Cannot adopt/certify | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| JRN-P01 | P01 — Alder Civic Services Office | Historical mandate, threshold, receipt≠acceptance, missing spend, no causal claim | Local vitest only; staging UNMAPPED | C3 | Additive fictional fixture implemented | LOCAL_PROVEN locally for additive K1–K5 fixture. Not product-journey acceptance. Not deployed. |
| JRN-S01 | S01 — Intergovernmental Health Secretariat | Successor briefing; missing handover | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| JRN-R01 | R01 — Harbour Professional Councils | Dual history; no silent inheritance | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| JRN-PS01 | Professional-services executive accountability journey | SYN-PS-001 chain; missing spend; no causation | Local vitest only; staging UNMAPPED | C3 | Additive fictional fixture implemented | LOCAL_PROVEN locally for additive K5 chain. Not T-gate PASS. Not deployed. |
| REALITY-R | Authority/provenance | R1–R4; two profiles | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| REALITY-D | Operating viability | D1–D4 | UNMAPPED | C3 / C4 | NOT_STARTED | DESIGNED |
| REALITY-T | Executive accountability | T1–T3; JRN-PS01 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| R1 | Admin without mandate | Deny consequential action | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| R2 | Source/claim truth | Attested basis; tamper deny | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| R3 | Contestability | History preserved | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| R4 | Accountable decision | Human + instrument; separate drafter | Local vitest only; staging UNMAPPED | C3 | Additive K4 implemented | LOCAL_PROVEN locally. Not R-gate PASS. Not deployed. |
| D1 | One kernel | Two K6 families unchanged core | Local vitest only; staging UNMAPPED | C3 | Additive K6 implemented | LOCAL_PROVEN locally. REALITY-D / D-gate remain NOT_STARTED. |
| D2 | Burden/integrations | Reference import; revoke | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| D3 | Operator experience | EN/FR desktop/mobile/SR | UNMAPPED | C3 / C4 | NOT_STARTED | DESIGNED |
| D4 | Client delivery lifecycle | Discover through exit | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| T1 | Accountability persistence | Chain persists | Local vitest only; staging UNMAPPED | C3 | Additive K5 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| T2 | Executive brief | Full decision dimensions | Local vitest only; staging UNMAPPED | C3 | Additive K5 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| T3 | Independent decision | No fabricated signature | Local vitest only; staging UNMAPPED | C3 | Additive K4 implemented | LOCAL_PROVEN locally. Not T-gate PASS. Not deployed. |
| C0 | Design baseline | Owner acceptance record | N/A — design | C0 | OWNER_ACCEPTED | DESIGNED |
| C1 | Development authorization | Owner grant recorded; doctrine amendment proposed, not implemented | Machine flag still false | C1 | OWNER_ACCEPTED development grant | DESIGNED |
| C2 | Live SAGE core | Staging, migration, auth, evidence, audit | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| C3 | Product R/D/T | Integrated fictional acceptance | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| C4 | Operations | Production-equivalent qualification | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| C5 | Client admission | Named tenant UAT | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| C6 | Release GO | Named tenant/revision/capability | UNMAPPED | C6 | NOT_STARTED | DESIGNED |

---

## 7. Forward matrix — OCI invariants, lifecycle, commercial, a11y, bilingual, exit, cross-cutting

| Requirement | Implementation surface | Test / qualification | Deployment evidence | Acceptance stage | Implementation | Evidence |
|---|---|---|---|---|---|---|
| OCI-MB | Mandate binding | A02/A03; K1 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| OCI-DL | Decision lineage | K4 history reconstruction | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| OCI-CR | Custody/restore | O04/O06 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| OCI-SU | Succession | A08/T08 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| OCI-WF | Writer fencing | Concurrent write / idempotency | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| OCI-TR | Truthful reporting | Report labels; no status inflation | UNMAPPED | C3 / C4 | NOT_STARTED | DESIGNED |
| OCI-EI | Evidence integrity | Manifest/hash/quarantine | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| LIFE-01 | Journey lifecycle | OCI phase alignment | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| LIFE-02 | Records lifecycle | Holds/destruction | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| LIFE-03 | Succession/steward change | A08 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| LIFE-04 | Deferral/closure | Honest deferral artifacts | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| LIFE-05 | Historical truth | A05/E08 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| OPS-01 | Dedicated staging | B-005 | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| OPS-02 | Availability/RPO/RTO targets | Measured staging; not current SLA | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| OPS-03 | Audit atomicity | Coupled write/audit | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| OPS-04 | Telemetry/alerts/incident | O05 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| OPS-05 | Restore/rollback | O06 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| COM-01 | Canonical price ladder | Ladder-only quotes | UNMAPPED | C5 / C6 | NOT_STARTED | DESIGNED |
| COM-02 | Onboarding | Scoping/consent/config | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| COM-03 | Institutional configuration | K6 preview/validate/apply/revert | Local vitest only; staging UNMAPPED | C3 | Additive K6 implemented | LOCAL_PROVEN locally. Not D4 walkthrough. |
| COM-04 | Support | Support deny of ratification | UNMAPPED | C4 / C5 | NOT_STARTED | DESIGNED |
| COM-05 | Renewal | T05 rejection preserved | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| COM-06 | Commercial exit | EXIT-01 K7 package | Local vitest only; staging UNMAPPED | C5 | Additive K7 module implemented | LOCAL_PROVEN locally at module level. Not C5. |
| COM-07 | Consent vs interest | No data use from interest | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| COM-08 | P5 unsold | D31 | UNMAPPED | C6 | NOT_STARTED | DESIGNED |
| A11Y-01 | Client journeys | Named-human keyboard/SR | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| BIL-01 | Journeys/templates/vocabulary | K8 vocabulary semantic EN/FR | Local vitest only; staging UNMAPPED | C4 | K8 vocabulary implemented | LOCAL_PROVEN locally for vocabulary only. Journeys/templates/G11 remain NOT_STARTED. |
| EXIT-01 | Departure package | `export-and-exit.test.ts` A14 / K7 | Local vitest only; staging UNMAPPED | C3 / C5 | Additive K7 implemented | LOCAL_PROVEN locally at module level. Not C5. Not deployed. |
| EXIT-02 | Engagement exit artifacts | Closure minute contract | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| XC-NOSCORE | CLEAR/CIVIC/SAGE outputs | E12 / K8 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR/K4/K5/K8 validators | LOCAL_PROVEN locally. Not C3. Not deployed. |
| XC-HUMAN | Decision authority | R4 / T3 | Local vitest only; staging UNMAPPED | C3 | Additive K4 implemented | LOCAL_PROVEN locally. Not C3. Not deployed. |
| XC-FICTION | Data plane | Fictional-only inventory | UNMAPPED | C1–C4 | NOT_STARTED | DESIGNED |
| XC-UE | Isolation | UE paths untouched | UNMAPPED | C1–C4 | NOT_STARTED | DESIGNED |
| XC-KERNEL | Frozen kernel | kernel.ts unchanged | UNMAPPED | C1–C4 | NOT_STARTED | DESIGNED |
| XC-FIRSTTOUCH | First-touch surfaces | Pages remain feedback-only | UNMAPPED | C1 onward | NOT_STARTED | DESIGNED |
| XC-DATA | Data class | `FICTIONAL_SYNTHETIC_ONLY` inventory | UNMAPPED | C1–C4 | NOT_STARTED | DESIGNED |
| XC-MACHINE | Doctrine machine gate | `authorized = false`; scoped `c1ProductShell` | Contract tests; kernel locked; public NO_GO | C1 | Machine permission implemented; product-shell UI not started | IMPLEMENTED for machine permission |
| C1-DEV | Protected-shell development | Owner grant recorded; machine block remains | Machine flag still false | C1 | OWNER_ACCEPTED development grant | DESIGNED |
| C1-DEMO | Private fictional demonstration | Later gate; not admitted by C1 | UNMAPPED | later demo gate | NOT_STARTED | DESIGNED |
| C1-REL | Product release | Not granted; public launch NO_GO | UNMAPPED | C6 | NOT_STARTED | DESIGNED |

---

## 7.1 Forward matrix — work packages, lanes, milestones, and clause aliases

| Requirement | Implementation surface | Test / qualification | Deployment evidence | Acceptance stage | Implementation | Evidence |
|---|---|---|---|---|---|---|
| L0 | Design baseline package | Ceiling, source map, IA, R/D/T and persona-action spec | N/A — design | C0 | OWNER_ACCEPTED design | DESIGNED |
| L1 | SAGE runtime / staging | Migration, identity/route, deployed RLS | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| L2 | SAGE-owned authority/provenance | No cross-app runtime import | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| L3 | CLEAR and executive packages | Human adoption; K4/K5 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| L4 | CIVIC UX / a11y | Product shell after machine amendment | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| L5 | Config / adapters / exit | K6/K7 | Local vitest only; staging UNMAPPED | C3 / C5 | Additive K6/K7 modules implemented | LOCAL_PROVEN locally for K6/K7 contracts. M365 adapter and Exit E remain NOT_STARTED. |
| L6 | Operational gates | Telemetry, incident, restore, support | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| L7 | Fictional demo and later client boundary | UAT and acceptance model | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| LANE-A | Platform SAGE truth | Exit A | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| LANE-B | Authority and provenance | Exit B / R-GATE | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| LANE-C | CLEAR and accountability | Exit C / T-GATE / JRN-PS01 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| LANE-D | CIVIC product UX | Exit D / G11 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| LANE-E | Config, integration, portability | Exit E / D-GATE | Local vitest only; staging UNMAPPED | C3 | K6/K7 additive modules implemented | LOCAL_PROVEN locally for K6/K7. Exit E / D-GATE remain NOT_STARTED. |
| LANE-F | Deployed operations | Exit F | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| LANE-G | Commercial and fictional demonstration | Exit G | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| LANE-H | Independent integration/acceptance | Exit H | UNMAPPED | C3 / C4 | NOT_STARTED | DESIGNED |
| M0 | Decision freeze | C0 / Phase 0 | N/A — design | C0 | OWNER_ACCEPTED | DESIGNED |
| M1 | Platform SAGE proof | C2 / Phase 2 | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| M2 | Institutional kernel | REALITY-R | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| M3 | Integrated CIVIC demo | Later than C1 demo admission | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| M4 | Production-equivalent acceptance | C4 / Phase 9 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| M5 | Controlled first client | C5 / Phase 10 | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| M6 | Repeatable product | C6 / Phase 11 | UNMAPPED | C6 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-01 | Invitation/redemption | PERSONA-14, A10 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-02 | Institutional adoption | D18, K4, R4 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-03 | Membership/role change | D08, A08 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-04 | Time-bound delegation | PERSONA-15, A04 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-05 | Question creation | D14, LIFE-01 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-06 | Scope amendment | D04, E11 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-07 | Source registration and classification | K2, D13 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-08 | Claim/attestation | K2, E01 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-09 | Contradiction/rebuttal | K3, E06 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-10 | Risk-tier escalation | E11, D14 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-11 | Independent review | D11, A07 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-12 | Ratification/deferral | K4, LIFE-04 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-13 | Resource commitment | K5, T01 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-14 | Observation/variance | D17, T02 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-15 | Executive brief | T06, T2, REALITY-T | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-16 | Source-linked export | K7, O03 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-17 | External recipient access | G6, A10 | UNMAPPED | C3 / C4 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-18 | Revocation | A08, O09 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-19 | Retention/hold | G8, D25 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-20 | Deletion and non-resurrection | O04, G9 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-21 | Succession | PERSONA-16, T08 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-22 | Client exit | EXIT-01, A14 | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| CLAUSE-ACT-23 | Incident/restore | O05, O06 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| CLAUSE-ACTOR-01 | Authorized actor | A01 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACTOR-02 | Unauthorized same-tenant actor | A02 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACTOR-03 | Wrong-tenant actor | A09, O01 | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACTOR-04 | Revoked/expired delegate | A04, A08 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACTOR-05 | System identity | A03, PERSONA-19 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-ACTOR-06 | Restricted-evidence subject | A10, A12, D20 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-01 | Platform admin impersonation | A02, A09, PERSONA-17 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-02 | Unverified authority label | E01, R2 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-03 | Wrong-source claim | E02 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-04 | Suppressed dissent | E03, R3 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-05 | Stale AI/snapshot context | E09, T10 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-06 | Unreviewed auto-decision | A03, E09, T3 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-07 | Causation overclaim | T02, D17 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-08 | Over-broad external invitation | A10 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-09 | Privileged case-data leakage | A12, E10 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-10 | Approval/export/revocation race | A04, O03 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-11 | Duplicate worker side effects | O02, OCI-WF | UNMAPPED | C2 / C4 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-12 | Inaccurate multilingual permission display | O07 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-13 | Inaccessible mobile critical action | O08 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-14 | Backup restoring revoked credentials | O04 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| CLAUSE-HR-15 | Method/tenant drift from shared UE change | D30, K8, XC-UE | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| CLAUSE-UX-01 | Institutional authentication / IdP | D08, PERSONA-14 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-UX-02 | Recognition ≠ adoption | D18, XC-HUMAN | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-UX-03 | Data subject/custody / Indigenous sovereignty | D12, O10 | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| CLAUSE-UX-04 | Read-only invited expert | PERSONA-14, O11 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-UX-05 | Historical truth | LIFE-05 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-UX-06 | Manual-baseline value; no promised savings | D2, OCI-TR | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-UX-07 | Capacity/latency; deny is correct function | D27, T10 | UNMAPPED | C4 | NOT_STARTED | DESIGNED |
| CLAUSE-SURF-CIVIC | CIVIC canonical surfaces | D22, XC-FIRSTTOUCH | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-SURF-CLEAR | CLEAR canonical surfaces | D14, D15, D18 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-SURF-SAGE | SAGE canonical surfaces | D08, D09, D25, D27, D23 | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| CLAUSE-EXEC-01 | Executive product proof questions | REALITY-T, T06 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-FLOOR-SYN | Synthetic presentation floor | JRN-*, C3 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-FLOOR-PILOT | Controlled client pilot floor | C5 | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| CLAUSE-FLOOR-CEILING | Complete ceiling | C6, D31 | UNMAPPED | C6 | NOT_STARTED | DESIGNED |
| CLAUSE-CHAL-01 | Front door vs product software | C01, XC-MACHINE | UNMAPPED | C1 | NOT_STARTED | DESIGNED |
| CLAUSE-CHAL-02 | SAGE implemented vs future-only prose | C02, C08 | UNMAPPED | C2 | NOT_STARTED | DESIGNED |
| CLAUSE-CHAL-03 | Shared authority vs UE fragility | C03, XC-KERNEL, XC-UE | UNMAPPED | C2 / C3 | NOT_STARTED | DESIGNED |
| CLAUSE-CHAL-04 | Tenant hierarchy | D07, JRN-R01 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-CHAL-05 | OCI score vs CLEAR no scoring | D14, E12, XC-NOSCORE | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR canon validator | LOCAL_PROVEN locally. Not C3. Not deployed. |
| CLAUSE-CHAL-06 | Procurement and licensing | D05, C04, COM-01 | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| CLAUSE-CHAL-07 | Partner conflict | O12, PERSONA-14 | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| CLAUSE-UNK-01 | Client-specific unknown capture contracts | Ceiling §8 | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| CLAUSE-REUSE-01 | SAGE-owned institutional modules | Ceiling §13 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-REUSE-02 | UE ontology not imported | Ceiling §13, XC-UE | UNMAPPED | C1–C3 | NOT_STARTED | DESIGNED |
| CLAUSE-REUSE-03 | `packages/institutional-governance-graph` read/projection only | Ceiling §13 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLAUSE-PARITY-01 | Synthetic CIVIC vs SAGE semantic comparability | Roadmap §11 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| EXCL-01 | First-pilot exclusions | Roadmap §10 | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| OPS-06 | 100% top-tier adversarial refuse | Roadmap §7 | UNMAPPED | C4 / C5 | NOT_STARTED | DESIGNED |
| OPS-07 | Source-linked or labelled exports | Roadmap §7 | UNMAPPED | C3 / C4 | NOT_STARTED | DESIGNED |
| OPS-08 | Zero unresolved critical blockers at pilot GO | Roadmap §7 | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| CLEAR-CONF-01 | High confidence | CLEAR §5 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not a score. Not deployed. |
| CLEAR-CONF-02 | Moderate confidence | CLEAR §5 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not a score. Not deployed. |
| CLEAR-CONF-03 | Low confidence | CLEAR §5 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not a score. Not deployed. |
| CLEAR-CONF-04 | Insufficient evidence | CLEAR §5 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not a score. Not deployed. |
| CLEAR-RUBRIC | Seven confidence dimensions | CLEAR §13 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not deployed. |
| CLEAR-TIER-1 | Level 1 minimum package | CLEAR §12 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not deployed. |
| CLEAR-TIER-2 | Level 2 minimum package | CLEAR §12 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not deployed. |
| CLEAR-TIER-3 | Level 3 minimum package | CLEAR §12 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not deployed. |
| CLEAR-TIER-4 | Level 4 minimum package | CLEAR §12 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not deployed. |
| CLEAR-FLOW | Seven-step CLEAR workflow | CLEAR §6 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLEAR-OUT | Named outputs and shared skeleton | CLEAR §§7 and 18 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLEAR-PRIV | Privacy/ATIP/records posture | CLEAR §14 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLEAR-AI | Automation/AI trigger | CLEAR §15 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLEAR-INCL | Inclusion/a11y/OL/GBA Plus/Indigenous traceability | CLEAR §16 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| CLEAR-OWN | Department owns the conclusion | CLEAR §19 | Local vitest only; staging UNMAPPED | C3 | Additive CLEAR objects implemented | LOCAL_PROVEN locally. Not deployed. |
| OCI-PH-01 | Recognition / OCRA | `canonical-method.test.ts` | Local vitest only; staging UNMAPPED | C3 | Additive K8 implemented | LOCAL_PROVEN locally. Not deployed. |
| OCI-PH-02 | Mapping | `canonical-method.test.ts` | Local vitest only; staging UNMAPPED | C3 | Additive K8 implemented | LOCAL_PROVEN locally. Not deployed. |
| OCI-PH-03 | Stabilization | `canonical-method.test.ts` | Local vitest only; staging UNMAPPED | C3 | Additive K8 implemented | LOCAL_PROVEN locally. Not deployed. |
| OCI-PH-04 | Infrastructure | `canonical-method.test.ts` | Local vitest only; staging UNMAPPED | C3 | Additive K8 implemented | LOCAL_PROVEN locally. Not deployed. |
| OCI-PH-05 | Intelligence / P5 gate | `canonical-method.test.ts`; P5 unsold invariant | Local vitest only; staging UNMAPPED | C6 | Additive K8 implemented | LOCAL_PROVEN locally as phase 5 pin. P5 remains unsold. Not C6. |
| OCI-VER | Method version 1.1 | `canonical-method.test.ts` | Local vitest only; staging UNMAPPED | C3 | Additive K8 implemented | LOCAL_PROVEN locally. Not deployed. |
| OCI-ART | Facilitator drafts; institution adopts | OCI method §4 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| OCI-REFUSE | Method refusals | OCI method §6.2 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| OCI-BOUND | Information boundary default refuse | OCI method §6.3 | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| OCI-KILL-01 | No named executive sponsor | OCI method §6.4 | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| OCI-KILL-02 | Active adversarial process | OCI method §6.4 | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| OCI-KILL-03 | Consent cannot be sustained | OCI method §6.4 | UNMAPPED | C3 / C5 | NOT_STARTED | DESIGNED |
| DELIV-01 | One pilot per institution | Delivery model | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| DELIV-02 | One sponsor per pilot | Delivery model | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| DELIV-03 | Facilitator-to-institution 1:1 | Delivery model | UNMAPPED | C5 | NOT_STARTED | DESIGNED |
| DELIV-WITNESS | Institutional witness adjacent, not PERSONA-20 | Delivery model | UNMAPPED | C3 | NOT_STARTED | DESIGNED |
| LADDER-01 | Self-serve cannot claim Phase 3–5 outcomes | Product ladder | UNMAPPED | C5 / C6 | NOT_STARTED | DESIGNED |
| LADDER-02 | One price table, one owner | Product ladder / CANON | UNMAPPED | C5 / C6 | NOT_STARTED | DESIGNED |
| LADDER-03 | P5 not sold | Product ladder | UNMAPPED | C6 | NOT_STARTED | DESIGNED |

---

## 8. Reverse matrix — implementation surface → requirements

| Implementation surface | Requirements | CCS-UDP-01 implementation | Deployment evidence |
|---|---|---|---|
| `packages/sage-core` additive institutional modules | K1–K8, D09, D13, D14, D15, D16, D17, D18, D03, D21, OCI-MB, OCI-DL, OCI-EI, OCI-VER, REALITY-R, C05/C06 | K1–K8 and CLEAR method objects LOCAL_PROVEN locally. REALITY-R, R-gate, REALITY-T, T-gate, REALITY-D, D-gate, C3 remain NOT_STARTED | Local tests only; staging UNMAPPED |
| `packages/sage-core` existing SAGE services | G1–G10 historical inventory; D25–D26; O01–O04 | NOT_STARTED for CCS-UDP-01 qualification | UNMAPPED |
| `apps/platform-admin` SAGE pages/API/lib | C05, X05, LANE-A, G2, D08, D29, K1–K8 | X05 actor-classification pass-through LOCAL_PROVEN locally. K1–K8 operator routes/page LOCAL_PROVEN locally for the focused allow/deny tests, including mandate revoke, source custody transfer, CLEAR escalate/finalize, accountability deliverable/closeout, and distinct fictional drafter registration for A07. Browser institutional-page exercise blocked by missing local `DATABASE_URL`/`AUTH_SECRET`. G2, D08, D29, LANE-A remainder NOT_STARTED | Local tests only; staging UNMAPPED; migration 0050 unapplied |
| SAGE SQL migrations 0032–0044 and later serialized migrations | B-005, C2, D27, OPS-01 | 0050 institutional snapshot table added in source with RLS. Not applied. B-005 remains open | UNMAPPED |
| `apps/civic` product shell, distinct from frozen kernel | D22, D23, LANE-D, PERSONA-01–19 landings, BIL-01, A11Y-01, C1 path | NOT_STARTED; C1 development grant recorded; machine doctrine still false | UNMAPPED |
| `apps/civic/src/kernel.ts` | XC-KERNEL; reference fixtures only | Frozen; must remain unchanged | N/A |
| First-touch CIVIC docs | XC-FIRSTTOUCH, C01, D06 | Must remain feedback-only | N/A |
| Institution configuration / adapters / exit | K6, K7, D21, D24, D28, COM-03, EXIT-01, REALITY-D | K6/K7 LOCAL_PROVEN locally. D24 M365 adapter, D28 full succession, REALITY-D / D-gate remain NOT_STARTED | Local tests only; staging UNMAPPED |
| Canonical method contract | K8, D01, D14, D30, C03, XC-NOSCORE | K8 SAGE-side contract LOCAL_PROVEN locally. UE-executed scoring-fixture parity unproven. C03 remains OPEN_CONFLICT | Local tests only; staging UNMAPPED |
| Dedicated SAGE staging | C2, C4, D27, B-001–B-005, OPS-*, G11–G13 | NOT_STARTED; B-005 open | UNMAPPED; Phase 0 live state unverified |
| Commercial collateral / OCI ladder (read-only prices) | D05, D32, COM-*, C04 | NOT_STARTED | UNMAPPED |
| `apps/union-eyes` | XC-UE, D30, C03 | Out of scope; no CCS-UDP-01 writes | N/A |
| Doctrine contract | C1 machine expression; XC-MACHINE | Scoped `c1ProductShell` implemented; `authorized` remains `false`; product-shell UI not started | Current `authorized = false`; kernel locked; public `NO_GO` |

---

## 9. Reverse matrix — test / qualification family → requirements

| Test family | Requirements | Execution |
|---|---|---|
| Persona-action matrix | D10, PERSONA-01–19, CLAUSE-ACT-01–23, ceiling §5 actor classes | NOT_STARTED |
| Authority scenarios A01–A14 | A01–A14, K1, R1, JRN-P01, JRN-R01 | A13 and A14 LOCAL_PROVEN locally at K6/K7 module level. Remaining A scenarios NOT_STARTED for product acceptance. |
| Evidence scenarios E01–E12 | E01–E12, K2, K3, D14, D19 | E04, E11, and E12 LOCAL_PROVEN locally in additive sage-core tests. Remaining E scenarios NOT_STARTED for product acceptance. |
| Accountability scenarios T01–T10 | T01–T10, K5, JRN-PS01, JRN-S01, JRN-R01 | T01–T06 and T10 LOCAL_PROVEN locally in additive sage-core tests. T07–T09 remain NOT_STARTED. Not T-gate PASS. |
| Operational red team O01–O12 | O01–O12, D23–D27, G6–G13 | O03 LOCAL_PROVEN locally at K7 module level. Remaining O scenarios NOT_STARTED. |
| Reality proofs R1–R4 | REALITY-R, K1–K4 | NOT_STARTED |
| Reality proofs D1–D4 | REALITY-D, K6, K7, D23 | D1 LOCAL_PROVEN locally for additive K6. D2–D4 and REALITY-D / D-gate remain NOT_STARTED |
| Reality proofs T1–T3 | REALITY-T, K5, JRN-PS01 | LOCAL_PROVEN locally for additive K4/K5. REALITY-T / T-gate remain NOT_STARTED |
| Golden journeys | JRN-P01, JRN-S01, JRN-R01, JRN-PS01 plus denial cases | P01 and PS01 additive fictional fixtures LOCAL_PROVEN locally. Product-journey acceptance NOT_STARTED. |
| SAGE gates G1–G15 | G1–G15, B-001–B-005 | NOT_STARTED; historical 005 not reused as current proof |
| Method integrity | K8, E12, XC-NOSCORE, C03 | E12, XC-NOSCORE, and K8 SAGE-side method contract LOCAL_PROVEN locally. UE-executed scoring-fixture parity unproven. C03 remains OPEN_CONFLICT. |
| OCI invariant matching | OCI-MB/DL/CR/SU/WF/TR/EI | NOT_STARTED |
| Bilingual/a11y | D23, BIL-01, A11Y-01, O07, O08, G11, B-004 | BIL-01 vocabulary semantic parity LOCAL_PROVEN locally in K8. Journeys, templates, a11y, and G11 remain NOT_STARTED |

---

## 10. Reverse matrix — deployment evidence → requirements

| Deployment evidence class | Requirements | Current state |
|---|---|---|
| Dedicated SAGE staging revision identity | C2, B-005, OPS-01, D27 | UNMAPPED / NOT_STARTED; Phase 0 live SAGE revision unverified |
| Applied SAGE migrations / `sage_%` tables | C2, B-005, X07 | UNMAPPED / NOT_STARTED |
| Non-owner RLS allow/deny | G2, O01, D26 | UNMAPPED / NOT_STARTED |
| Telemetry round-trip, PII scrub, named alert, drill | B-001, B-002, G12, O05 | UNMAPPED / NOT_STARTED |
| Restore round-trip and non-resurrection | B-003, G13, O04, O06, OCI-CR | UNMAPPED / NOT_STARTED |
| Deployed EN/FR and named-human a11y | G11, B-004, D23, O07, O08 | UNMAPPED / NOT_STARTED |
| Recipient mailbox receipt | G6 | UNMAPPED / NOT_STARTED |
| Live destruction | G9 | UNMAPPED / NOT_STARTED |
| Production-equivalent chaos/security/records | C4 | UNMAPPED / NOT_STARTED |
| Client UAT | C5 | UNMAPPED / NOT_STARTED; separate grant |
| Release GO | C6 | UNMAPPED / NOT_STARTED; separate grant; public launch NO_GO |

Local unit tests alone cannot clear C2 or C4.

---

## 11. Reverse matrix — acceptance stage → requirements

| Stage | Requirements that must be dispositioned before the stage can be accepted | Current stage state |
|---|---|---|
| C0 | D01–D34, REALITY-R/D/T, C01–C08 recorded | OWNER_ACCEPTED 2026-11-23 |
| C1 | C01 distinction; named paths, data, environment, personas; kernel freeze; UE isolation | Development grant OWNER_ACCEPTED 2026-12-24; machine doctrine still false; demo/release not granted |
| C2 | LANE-A exit; C05/X05; B-005; G2; D08; D26; O01; live staging admit/refuse | NOT_STARTED as accepted core proof. X05 locally proven; B-005, G2, D08, D26, O01, and live staging remain unproven. Mapped to Phase 2, with Phase 7 staging prerequisite |
| C3 | REALITY-R/D/T; K1–K8; A/E/T/O; four journeys; PERSONA-01–19; XC-NOSCORE; XC-HUMAN; XC-FICTION | NOT_STARTED. Mapped to Phases 3–6 implement and Phase 8 execute |
| C4 | G11–G13 off NOT_PROVEN; B-001–B-005 closed or explicitly remaining with owner disposition; D23; D27; O05–O08; production-equivalent proof | NOT_STARTED. Mapped to Phases 7 and 9. C4 not granted. Target of CCS-UDP-01 Phases 1–9 without implying institutional deployment |
| C5 | D32; COM-*; real mandate/consent/UAT/exit; C5 grant | NOT_STARTED. Phase 10 separate grant |
| C6 | D33; named tenant/revision/capability GO | NOT_STARTED. Phase 11 separate grant. Public launch NO_GO |

---

## 12. Orphan check

Every primary ID in the requirements register appears in at least one forward row of this matrix, including L0–L7, LANE-A–LANE-H, M0–M6, CLAUSE-*, CLEAR-*, OCI method/delivery/ladder clauses, XC-DATA, and XC-MACHINE. Reverse rows cover surfaces, tests, deployment evidence classes, and stages C0–C6.

No implementation surface is marked complete. X05 local tests were executed and passed. No deployment evidence is marked proven for CCS-UDP-01. C2, G2, and staging remain unproven.
