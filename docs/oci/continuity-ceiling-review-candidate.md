# OCI continuity ceiling — architecture review candidate

Status: proposed internal engineering review; not canon, not a sale or activation authorization.
Baseline: 30a11767d8b8c61f191faeb8429724884b77faa4. Prepared 2026-12-20.
This document does not supersede the six canonical OCI files or the historical implementation status matrix.

## Constitutional boundary

Preserve Recognition / Mapping / Stabilization / Infrastructure / Intelligence, all frozen OCRA dimensions, weights, bands, fairness and comparability invariants. No new score, person inference, ranked institution, compulsory identity, autonomous decision, legal assertion, live ingestion or external communication. P5 remains gated; no P5 schema or sales change. CIVIC remains feedback-only first touch. Institution consents, facilitator drafts, institution adopts/declines. OCI engagement kill criteria remain in force; exercises never authorize intervention in an active contested process. Union Eyes release and dues boundaries remain unchanged.

## Gap register and exit evidence

| ID | Gap / intended improvement | Evidence required for closure |
| --- | --- | --- |
| CE-01 | G5 nested traceability state mutable after validation | Detached immutable JSON snapshot; mutation attacks; input remains unchanged; deterministic replay; existing score non-regression |
| CE-02 | G6 rendered recommendations not necessarily linked | Enumerate all report/export call sites; derive actual surfaced set, not a convenient subset; refuse or explicitly suppress unsupported assertions; omission, empty, orphan and duplicate tests |
| CE-03 | Derived finding vs institutionally adopted finding | Explicit draft/adopt/decline/dispute/supersede/withdraw and correction history; authority, scope and version bound to every transition; never conflate computation with adoption |
| CE-04 | Reconstruction intelligence | Reconstruct a decision, rationale, policy version, lawful authority and evidence without original steward; distinguish missing, contradictory, revoked and inaccessible sources; document non-reconstructability; no invented narrative |
| CE-05 | Continuity dependency mapping | Map essential service, obligation, role (not person score), records, infrastructure, suppliers and external settlement dependencies; evidence and consent per scope; flag circular, unverified and concentrated dependencies |
| CE-06 | Scenario and exercise evidence | Add non-scoring stress exercise layer within Mapping/Stabilization/Infrastructure; scenario assumptions, expected service limits, observed outcomes, restoration objectives, fallback authority and adopted corrective actions; no prediction or resilience guarantee |
| CE-07 | Stabilization effectiveness | Demonstrate burden reduced rather than displaced; pre/post evidence, deferral owner/review date, actual successor handover and re-exercise; do not claim stabilization from document production |
| CE-08 | Portable institutional archive and runtime | Customer-owned export, readable archive manifest, restore and verification outside primary provider; bounded offline authorization, revocation, safe synchronization and custody recovery; manually deliver if software unavailable |
| CE-09 | Evidence privacy and runtime assurance | Verify free-text refusal in applicable modes including all ingestion paths; tenant boundary, data minimization, privileged access, consent withdrawal, retention/deletion, backup/restore, residency, no personal scoring; separate OCI-specific runtime proof |
| CE-10 | Legal source traceability and recourse | Qualified source review, jurisdiction/applicability/version and conflict handling, correction/appeal, procedural fairness, contractual ownership/exit; no verified-law claim without evidence |
| CE-11 | Facilitator and empirical qualification | Blind paired ratings, real inter-rater observations, threshold sensitivity and documented dissent; no fabricated reviewers; respect certification and paid-engagement prerequisites |
| CE-12 | Delivery and assurance | Bilingual/accessibility testing; manual operating pack and actual institution-consented pilot; independent technical review and separately authorized external feedback; artifact handover and service proof |

CE-01/02 map to G5/G6 in docs/oci/superseded/government-readiness/IMPLEMENTATION_STATUS.md. CE-09/10/11/12 map to its S/L/P and G7-G10 limitations. Treat dated register statuses as historical pending evidence; no promotion from this document. CE-03–08 are proposed bounded extensions, not assertions that no existing mechanism exists. Inventory and reuse the existing workbook engines and runtime/stabilization roadmap before any new implementation.

## Exercise architecture (proposal)

One clock, no new product layer. Recognition: identify declared scope and sponsor; no additional assessment burden without consent. Mapping: essential service → accountable role/authority → obligation → dependencies → evidence → fallback. Stabilization: exercise a selected breakpoint, record observed service and evidence, compare against institution-approved objectives, draft stabilization/deferred item; institution ratifies or declines. Infrastructure: repeat exercises, preserve adopted plan and export/restore receipts. Intelligence: excluded.

A scenario records its version, institution scope, assumptions, impacted essential service IDs, consent reference, permitted evidence references, service objective, test steps, observed result, limitations, reviewer/adoption state and corrective action refs. Scenario results are descriptive (observed / not observed / not exercised / refused), never an OCRA numeric input or institution ranking. Time-to-recover and permitted service interruption are scenario-specific operational measurements, not person metrics. Financial disruption is a dependency exercise only: no custody, currency issuance, payment facilitation or regulatory evasion.

Initial fictional scenarios: unavailable bank settlement; loss of cloud/identity provider; communications outage; sudden steward departure; unavailable AI; supplier interruption; conflicting delegation; combined disruption. Use fictional data first. Do not test live sensitive systems or send external communications on this branch.

## Internal adversarial challenge ledger

| Claim | Challenge | Required evidence / disposition |
| --- | --- | --- |
| Receipt is immutable | Modify caller-owned nested arrays or a citation after integrity computed | CE-01; source test then exact-head independent review |
| Recommendations defensible | Render a recommendation from another assessment or omit surfaced IDs | CE-02; capture actual rendered set, no silent success |
| Evidence supports decision | Contradict source, revoke consent or change policy after draft | CE-03/04; provenance, invalidation and explicit refusal |
| Continuity improves | Transfer burden to another unrecognized steward | CE-07; reject displacement, document deferral |
| Offline operation is safe | Revoked role, stale cache, conflicting changes, lost key | CE-08/09; refuse unauthorized activity, reconcile explicitly |
| Assessment is fair | Same answers with changed context, AI unavailable | Frozen score non-regression and human-led manual path |
| Aggregate protects institutions | Small groups, repeated filters, differencing or revocation | Existing P5 gates and privacy review; no publication |
| Public-facing language is accurate | Reviewer mistakes a synthetic exercise for empirical or external validation | Evidence-class labels; no procurement/readiness promotion |

## Review and acceptance sequence

1. Reconcile remote baseline against founder's current worktree; preserve unrelated changes and existing doctrine.
2. Architecture challenge before CE-03–12 expansion. Tests before code for each approved slice. Reuse established review protocol: claim → challenge → evidence → verdict → conditions.
3. Run scoped regressions, frozen-score contract suite, doctrine validation and AGENTS.md required checks; retain exact commands/results, SHA, diff and limitations. Do not claim tests executed from static inspection.
4. Independent Claude/Codex reviewer on exact head, separate from implementation; no self-approval or synthetic external validation. Any head change invalidates prior approval. Resolve findings then re-review. Founder owns acceptance. No merge or deployment on unreviewed work.
5. Keep engineering qualification separate from empirical/legal/external gates. Ceiling means each applicable claim has evidence, exclusions have explicit disposition and unresolved gates remain visible—not that every possible feature exists.

Current state: proposal, internal challenge only. No runtime test, independent review, external validation, procurement readiness, commercialization or founder acceptance asserted.


## Increment 2 — adversarial source review (2026-12-20)

- Branch governance rejected the original branch family; preserved all three original commits on the approved feat/ family. No policy exemption.
- CE-01: scope receipt to trace.assessmentId, reject mismatch, mark duplicate finding IDs invalid, fail closed for a citation without a matching finding. Tests authored before implementation. These controls do not establish provenance of arbitrary supplied findings or authenticity of a persisted receipt.
- CE-02: actual PDF routes /api/icra/report/[assessmentId], /api/ocra/report/[assessmentId] and /api/oci/report/[assessmentId] converge on a handler that loads a persisted maturity profile and passes it to mapToPdfReportData. The mapper generates free-form narrative recommendations with no stable finding refs. The scoring profile also uses rec_* IDs whereas the finding rules use rec.*; recommendationsForBand is a separate catalogue. Do not normalize or assert equivalence by string substitution. The PDF template now explicitly labels its planning recommendations self-assessment guidance, not verified findings or adopted stabilization. A rendering regression test asserts this disclosure. Existing recommendations remain available as optional guidance; no new evidence is fabricated. This is an interim truthfulness fix, not end-to-end closure.
- Remaining CE-02: inventory web/results/email/other export consumers, classify each recommendation as general guidance or evidence-linked, reconcile versioned recommendation identity and actual payloads, bind findings to assessment/evidence/adoption, pass exact rendered set through a publication gate, reject mismatched or missing proof, and verify rendered output. Preserve frozen score math. The current PDF mapper also defaults missing burden score to 50; audit display and narrative consumers before changing this separate data-truth defect.
- CE-03 onwards: architecture review required before implementing new lifecycle or runtime contracts. No additional canonical claims or P5 work.
- Historical PR checks showed branch naming failure, several successes and multiple pending runs; no independent review. Results on old head do not qualify new head. No local tests executed in connector session.


## Increment 3 — bounded recommendation candidate projection (2026-12-20)

The scoring profile, PDF planning suggestions and evidence-derived findings are distinct products of computation. The web results surface (ICRAProfile) now labels its cross-dimensional outputs assessment signals and its next steps optional self-assessment guidance. This is an English-copy correction in the existing surface; complete localization and rendering qualification remain open. The email-results handler sends a link rather than rendering recommendations itself; the result and profile APIs and downstream consumers still need a complete census.

A new server-side pure candidate projection in lib/icra/traceability/recommendationCandidates.ts derives findings from the supplied scoring trace and reviewer evidence inputs, maps exact finding-rule IDs to neutral action titles, and passes the actual projected ID set to the traceability builder. It binds the draft to the canonical substantive scoring payload hash, returns immutable supporting finding references, refuses unknown IDs, and never accepts caller-provided findings, arbitrary recommendation text or adoption state. Empty evidence yields no evidence-linked recommendations. Legacy rec_* and independently generated PDF copy are not silently aliased to the candidate catalog. No scoring core changes.

Adversarial review (internal source inspection only):
- Cross-assessment replay: assessment ID is carried in the canonical scoring digest. A hash is not a signature or proof of evidence origin.
- Orphans: exact generated candidate set is checked; this does not prove that any downstream rendered set equals it.
- Missing evidence: no finding-backed candidate can be generated solely from band or commercial CTA.
- Adoption spoof: result is always draft_only; supplied reviewer evidence is not itself authenticated, authorized or validated by this pure function.
- Catalogue drift: unrecognized finding-rule ID refuses generation rather than silently inventing a mapping.
- Integrity: detached snapshots; no trusted persisted receipt, tenant scope, durable adoption or publication authority is established.

CE-02 exit still requires verified evidence custody and institutionally authorized publication, integration and rendered-output tests across actual consumers. The new projection intentionally is not wired into production report routes; no schema, adoption transitions, external legal claims, scoring, P5 or commercial gates change. CE-03 must bind institution scope, candidate content/version, decision authority, consent status and monotonic event history to adoption; withdrawal or supersession must invalidate future publication. A proposed decision model is subject to architecture challenge before runtime implementation. An independent exact-head review and execution of the scoped and required CI suites remain outstanding.
