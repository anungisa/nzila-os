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


## Increment 4 — CE-03/04 decision lineage architecture (internal proposal)

Existing mechanisms to reuse: workbook consent (purpose-scoped persistence/process/share/checkout), OCRA server-stamped acknowledgment, AI narrative reviewer workflow, workbook continuity lineage and reciprocity ratification. None of these alone proves institutional adoption of an exact evidence-derived candidate. In particular, a facilitator's AI narrative approval is not governance adoption, and an anonymous assessment acknowledgment is not institutional authority.

Proposed narrow first slice: a pure, non-authorizing decision-history inspector. The subject binds institution ID, assessment ID, candidate digest and evidence-bundle digest. The candidate digest covers its version and full candidate content, not only the scoring hash. Each event carries its subject digest, sequence, predecessor digest, decision, recorded UTC timestamp, institutional authority/consent/decision/rationale/governing-instrument references, and (only for supersession) a distinct successor candidate digest. References are opaque; do not collect names or free-text decision content here. A caller supplies an independently obtained expected head/count checkpoint; the inspector checks chain continuity and transition legality. A consistent chain is not authenticated and never grants permission or establishes that a cited instrument exists. No persistence, API, authority role, adoption publication, or actual institutional decision is introduced.

Transitions: draft → adopted/declined/deferred/withdrawn; deferred → adopted/declined/withdrawn; adopted → disputed/withdrawn/superseded; disputed → adopted/declined/withdrawn/superseded. Declined, withdrawn and superseded are terminal for that subject; corrections that change content require a fresh subject. No action ratification or outcome verification is inferred from adoption. For eventual publication, resolve every reference against institution-scoped authoritative records, verify actor authorization at decision time and current consent/revocation at use time, compare-and-swap the durable head, require independent evidence of the checkpoint and bind the actual delivered content. A consistent but unauthenticated chain must remain non-publishable.

Internal challenge: replay another tenant or candidate; alter sequence/predecessor/content; omit final withdrawal; provide a non-UTC time; supply future or backdated events; self-supersede; re-adopt terminal subject; claim authority via fabricated opaque refs. Structural checks address shape, chain, ordering and pinned checkpoint only. Runtime trusted clock, authenticity, evidence access, revocation, legal authority, concurrency, confidentiality and durable publication are residual gates. CE-04 must additionally distinguish available, missing, inaccessible, contested and revoked source records; no rationale reconstruction from hashes alone.

CI evidence at prior head b7d3c9347797c7ede8e9775dc183d6539572e2a2: Branch and Tag Governance, Union Eyes Security Regression, Doc Hygiene and other checks passed; Trivy, Governance and GA failed. Dependency audit reported unwaived critical advisories 1250823 (cross-spawn), 1251025 (websocket-driver), 1253287 (vite); Trivy identified cross-spawn 7.0.6 and websocket-driver 0.7.5. No exemption or lockfile changes in this scoped branch. Independent review absent; full regression and hosted acceptance were still running when inspected. These are release blockers, not a basis to declare the candidate qualified.


### Increment 4 source disposition

The draft candidate now has a domain-separated content digest over the complete server-derived candidate, including the finding snapshot, version and recommendation titles/references. Separate evidence-bundle digest remains mandatory. The new decisionLineage module checks exact field shape, subject binding, sequence and predecessor digest, duplicate decision references, legal state transitions, UTC time order/cutoff, supersession target and expected count/head. It also computes reference coverage for evidence bundle, authority, consent, decision, rationale and governing instrument. Missing references remain missing; contested, inaccessible and revoked are separate states. Duplicate, foreign-subject or unexpected inventory records are refused; empty history is no_decisions. All results explicitly deny publication authorization and substantive reconstruction verification. Source tests authored before each implementation slice; no runtime integration or authorization implied.

The previous head's full regression, native PostgreSQL, preview and browser acceptance runs were subsequently cancelled; no pass inferred. Independent review still required. The critical dependency issues must be remediated on a separately qualified supply-chain change, not waived by this programme. Next: exact-head test execution and review, then scope/authority/evidence resolver integration with existing institutional persistence and an independently obtained checkpoint. CE-02/03/04 remain open until end-to-end evidence and publication are demonstrated.


## Increment 5 — CE-05/06 dependency and exercise architecture

Reuse the existing Continuity Landscape, Dependency Graph, Breakpoint Engine, Survivability Matrix and Reconstruction Burden Analyzer for mapping and facilitation. Do not repurpose their relative heuristic values as demonstrated survival probabilities. The existing undirected graph silently filters unknown edges, and its critical articulation check tests directly connected surviving endpoint pairs (the retained direct edge makes disconnection impossible); missing optional topology inputs also default to zero. Record these as legacy diagnostic issues requiring separate contract review; do not silently alter legacy assessment/workbook outputs in this slice.

Add a distinct, non-scoring operational dependency exercise projection inside the existing workbook engine estate. Model scoped essential services and abstract resource dependencies (role, authority, records, technology, finance, supplier, obligation, communications), with AND between required groups and OR within each group. Every node has declared baseline availability and a declared dependency completeness flag. An incomplete map never establishes positive availability for that node; known unavailable requirements can still prove a modeled failure. Scope includes institution/workbook IDs; scenario names affected node IDs and binds to an exact map digest. Reject duplicates, dangling references, circular requirements and unknown scenario failures rather than silently filtering; cycles require a facilitator to clarify bootstrap/alternate paths. Do not imply alternative suppliers are independent when they share a prerequisite. No person IDs, labels, ranking or free text. Use abstract references only; runtime must validate data minimization and authorization.

Adversarial cases: shared bank/cloud dependency defeats two apparent alternatives; missing baseline must not become healthy; incomplete mapping prevents positive result; a wrong map digest refuses replay; service has no required groups only when explicitly declared complete; multiple simultaneous failures; malformed graph refusal; scenario output always hypothetical, no observed outcomes inferred. Separate observed exercise records from projection, and bind future observations to exact scenario/map, institution-approved objectives, authorized consent and evidence. Do not call simulated or reported outcomes independently verified. No production hooks or P5 changes.


## Increment 6 — CE-07/08 stabilization evidence and portable handover

Existing redistribution execution, carrier-consent ledger, reciprocity ratification, residual concentration reader and stabilization state machine remain authoritative within their documented boundaries. Carrier count is not a measurement of actual burden relief. The residual reader treats new process scope as pre-count zero and the longitudinal envelope returns underlying fields even when its statement says withheld. These require separate legacy contract/privacy review; do not use either to certify improvement or publish P5 data.

CE-07 adds a strictly process-level paired observation contract: same institution/workbook, intervention, declared protocol, authority/consent references and complete fixed process scope, distinct baseline/followup evidence references and increasing UTC timestamps. Compare reported manual recovery effort and service interruption per process; no improvement claim if any process regresses, any measurement is missing, or followup independent handover was not reported completed. Only controlled-exercise pairs can yield reported improvement; synthetic/tabletop evidence cannot establish actual relief. No individual workload telemetry, ranking or person scoring. This is not a gate transition, proof of successor competence, or permission to act: independent verification, informed consent, reciprocity, comparable workloads and actual institutional ratification remain required. Process-level aggregates cannot detect displacement within a process; require trusted qualitative review.

CE-08 adds an independently portable manifest byte-inspection contract, not an export endpoint. The existing workbook PDF route is claimed-only, tier-gated and audited; preserve those access controls. Exact expected scope, manifest digest and required artifact kinds must be obtained independently from authoritative custody. Reject unsafe paths, duplicates, missing/extra payloads, mismatched lengths/hashes and empty archives. No extraction, file writes, encryption claim, decryption, authenticity, semantic validation, custody or actual restoration asserted. A restore rehearsal must still read records with independent tooling, resolve decision/evidence lineage, verify authorization and demonstrate essential workflows outside the provider. An authorized customer-owned export must separately enforce consent, data minimization, retention, revocation and sensitive record handling.

Adversarial challenge: aggregate improvement conceals worse process; omission of difficult work; same evidence copied to both windows; cross-scope replay; synthetic exercise promoted as actual; path traversal; case/path collisions; tampered or missing bytes; self-supplied checkpoint; manifest integrity mislabeled restoration. New pure contracts never authorize transition, export or publication. Independent exact-head review and runtime qualification remain outstanding.


## Increment 7 — CE-09/10 privacy suppression and legal-reference boundaries

Prior head c9681531: native PostgreSQL acceptance, preview workflow, security regression, bootstrap provenance and multiple governance checks returned success; Trivy, Governance and GA failed. This is historical exact-head evidence only; no independent review. No new production action.

CE-09: enforce actual suppression in the existing longitudinal stabilization envelope and its trajectory reader, preserving the published types and the existing default minimum of five. Reject malformed/negative/non-integral counts and invalid requested thresholds, prevent a caller from lowering the floor, reject inconsistent count bounds. Suppression does not establish cross-institution anonymity: workflow counts are not distinct institutions, repeated-query leakage is not addressed, and P5 remains closed. Existing workbook withdrawal route uses shared access controls; durable revocation, races, copies, and retention need separate runtime proof. New source contracts cannot authorize processing.

CE-10: distinguish the existing evidence-floor helper from legal applicability. A confirmed instrument reference is not proof that a provision applies to the institution or event. The current buildCitation API lacks institution, effective-as-of and applicability authority context; it must remain reference-only (or withheld) even for an authoritative source. Preserve the pure evidence-floor helper, do not alter OCRA scoring or invent law. Future applicability adjudication needs trusted jurisdiction, version, clause, effective period, explicit counsel/competent authority decision and conflict disposition. Recourse must record a contested exact subject and preserve earlier versions rather than overwriting institutional history. Legal validation and institutional consent remain external gates.


## Increment 8 — CE-11/12 empirical measurement and delivery assurance

The existing reliabilityStudy engine has five numeric agreement metrics but computes its procurement-floor flag after filtering away missing metric values. This permits a partial study to appear complete. It also lacks exact panel and unique observation validation. Harden the existing engine rather than invent another methodology: all five metrics must meet the documented targets, versions must be pinned, IDs unique, ratings fully crossed and within domain. Pooled nominal categories must share category count; even then their semantic alignment requires a preregistered protocol. Do not treat numeric targets as empirical qualification. Preserve score math and confidence direction. Synthetic fixtures exercise arithmetic only. Real blinded independent reviewer observations, consent, calibration-set version, protocol, case diversity, independence, missingness and statistical uncertainty need qualified review. Historical targets are not proof of procurement readiness.

CE-12: use canonical delivery model, pilot framework, scope template and signed closure minute. Add a manual qualification checklist with exact evidence requirements and explicit dispositions. No pilot activation, sales commitment, external communication, facilitator certification or P5 change. Require actual independent archive restore and successor exercise, English/French delivery and accessibility validation, authority/consent/recourse, and institution-owned handover. Distinguish a real institution's choice to defer from a failed technical qualification. Existing three critical dependency findings remain release blockers. Prior head 02ed18b8 passed security regression and multiple governance checks; Trivy, Governance and GA failed; full qualification still incomplete. No independent reviewer verdict.


## OCI-CE-C01.1 — source convergence increment

Correct the legacy graph rather than duplicate it: define critical articulation as a node whose removal increases connected components in the subgraph of load-bearing (weight 3/4) edges. This is structural connectivity, not directed service availability; lower-weight alternatives do not establish load-bearing substitution. Reject duplicate nodes, invalid or duplicate undirected edges and dangling endpoints; detach returned data. CE-05 remains the separate hypothetical service projection, not an alternate graph score.

Expose declaration coverage in legacy topology. Retain numeric placeholders for compatibility but mark unknown axes explicitly; exclude them from favorable signals and worst-axis interpretation. Incomplete coverage cannot establish a broadly distributed overall posture; retain known adverse signals. This is a conservative descriptive posture, not a score change or verification of declarations. Surface quadrants previously computed from marginal totals are estimates, not measured intersections; explicitly label estimated counts, do not state exact findings from them. Full consumer census and localization remain needed.

Residual concentration compares only matching process IDs; unknown baseline/follow-up stays null, empty or changed scope is not comparable unless a known matched regression exists. Zero must be explicitly supplied. Reject invalid counts and duplicates; defer redistribution offer if comparison is not comparable after existing reciprocity/consent checks. This is carrier-coverage evidence only, never CE-07 proof of burden reduction. No actual interventions or deployment. Exact-head qualification and independent review remain open; prior-head Governance failure persists.
