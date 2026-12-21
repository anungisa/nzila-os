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


## OCI-CE-C01.2 — institutional access and withdrawal convergence

The existing claimed-workbook boundary admits the claimant or same-org steward; it does not establish authority to adopt an institutional finding. OCRA acknowledgement, platform AI narrative review, and the P2 adaptive handoff are likewise not governance adoption. The adaptive handoff intentionally carries no identifiers; no persisted assessment-to-workbook adoption link or authoritative evidence/adoption journal was established in the inspected schema. Do not invent that link from shared organization IDs or repurpose general JSON payloads as trusted decision records.

Add a narrow server-side institutional read adapter over the existing transaction boundary. Require authenticated claimed actor, exact stamped institution/workbook and unchanged owner, re-read active consent with a shared row lock inside the actual protected transaction, audit the read before invoking the scoped consumer. No bearer path, fallback organization or cross-institution join. A consent digest identifies the exact current stored grant; it is not a signature, publication permission or legal authorization. No new route or adoption permission. The consumer must scope all reads to the supplied workbook; this is not a universal RLS guarantee.

Correct the existing withdrawal route: lock the current workbook row for update, compare ownership/organization, recheck preclaim capability, require attributable audit context, and require a returned updated row before success/audit. Audit remains atomic with mutation; concurrent withdrawal sees the committed state under ordinary read-committed semantics or fails on serialization conflict. This does not close races in other existing routes whose callbacks do not recheck current consent, nor revocation after bytes leave custody. Native SQL/grant, concurrency and downstream route tests are required.

Next persistence slice: explicit institution-governed mandate and versioned subject/evidence association, scoped immutable event journal + independently held checkpoint, transactional compare-and-swap, current revocation and recourse, atomic audit. Do not use purchase tier, steward role or platform staff as a substitute for competent adoption authority. Requires schema/role review and native database proof before enabling a write or publication path. Previous head 25b22cb6 passed security regression, preview workflow and several governance checks; Governance, GA and Trivy failed; regression and native/browser acceptance still incomplete at inspection. No independent review recorded.


## C01.2 continuation — reuse the Institutional Authority Kernel

Platform SQL 0013 already owns the durable authority mandates, issuance rules, approval requests, approval decisions, and append-only authority events. Governance policy explicitly distinguishes individual votes from collective approval, excludes self-approval and recused/adverse parties, and enforces high-risk independent approvals without delegation. Do not create a competing mandate registry or infer institutional authority from a job title.

New read-only adapter inspects existing persisted approval request + vote rows in one tenant/subject-scoped SQL statement, refuses missing or contradictory records, and recognizes only a recorded high/critical-risk satisfied ceremony with sufficient direct independent votes. This conservative initial OCI inspection profile is an engineering constraint, not a universal institutional legal quorum rule. It does NOT establish adoption: the binding itself must be resolved from a trusted immutable institutional subject registry, and the competent governing instrument must establish the approval scope. No write route, automatic approval, caller-provided authority or release.

Persistence remains a schema-authority decision: choose a single canonical owner of OCI decision subjects and evidence associations, use the existing approval request subject UUID, bind exact candidate/evidence/consent digests and governing-instrument version, preserve separate durable recourse events with optimistic checkpoint compare-and-swap. Do not create business-authoritative tables under an arbitrary cache owner. Existing approval request/decision records alone cannot resolve those bindings or current legal applicability. Native grant and concurrent revocation checks are required.

Previous head 990553ed: full regression failed before whole application tests at stale transitive authority census; contract suite 10,175 passed / 2 failed (expired fleet governance exceptions, stale GA report), financial regression succeeded. Do not fabricate fresh generated evidence or waive dependencies. Independent review absent.


## C01.2 continuation — exact institutional ceremony binding

The existing kernel approves a subject UUID, not the bytes of an OCI recommendation or a decision event. A reusable finding subject would let an old approval ceremony appear to authorize a later correction, dispute or supersession. The binding must therefore distinguish the stable versioned finding subject from a unique immutable ceremony subject per proposed decision. Pin the complete candidate/evidence subject, workbook, consent version digest, governing-instrument version digest, predecessor count/head and exact proposed event; the kernel approval request must name the ceremony UUID, not an entire assessment/workbook. Reserve IDs before opening the ceremony; event decisionRef is the ceremony ID, authorityRef the associated approval request, consentRef and instrumentRef the respective pinned digests. Distinct ceremony/approval IDs for each event. A new consent version or evidence/candidate change requires a new appropriately scoped proposal; never rewrite a historical decision.

The executable composition uses the existing approval reader and structural lineage engine. It checks the independently pinned proposal against current institutional context before loading any votes. A match is only structural and historical: no adoption, publication or persistence authority is granted. The new inputs must ultimately be loaded from the same authorized transaction, not from HTTP parameters or client assertions.

Proposed storage ownership: PLATFORM_SQL_OWNED business records (forward-only lineage); not workbook_modules payload, not DRIZZLE_SCOPED, not an additional mandate registry. Require architecture review of three canonical relations before adding runnable migrations: immutable institution/assessment/workbook/candidate/evidence association; immutable per-event ceremony proposal and kernel request association; append-only decision event journal with unique sequence/decision/approval and exact same-scope FKs plus durable count/head CAS. The existing authority kernel remains the sole source for collective approvals. Use separate read/write authority, force RLS, scoped grants, source-bound eligibility, audit and no direct tenant DML that bypasses the command boundary. Hashes are content identifiers, not signatures; custody, revocation, authenticated mandate, instrument applicability and actual delivery must be resolved independently. Do not create records merely because a workbook is claimed or paid. No schema is activated by this increment.

Exact-head 9cbc9d42 full-regression logs: application stopped before the whole app test suite at stale transitive authority census. Contract suite 307/309 files, 10,175/10,177 tests passed; failures: expired platform-concern-adoption exception (2026-11-30), stale GA-check report. Financial regression passed. Existing critical dependency advisories and independent review remain outstanding. Do not refresh evidence timestamps by hand or extend waivers as a substitute for remediation.

Temporal challenge correction: the ceremony pins its trusted creation time and immutable decision intent, excluding the eventual recordedAt field. The recording clock is supplied by the protected transaction, not a client. Historical checkpoint must already exist as of proposal time. All approval votes and the final ceremony decision must be within the proposal-to-recording window. No backdating an event to match an old approval, no reused ceremony, and no post-decision approval. The new source inspection still returns adoptionAuthorized/publicationAuthorized=false for every outcome; a durable transaction clock, governed store and mutation boundary remain necessary.


## C01.2 continuation — isolated persistence qualification candidate

The candidate SQL lives outside both governed migration roots and their journals, under db/qualification. It creates a disposable schema only. No deploy, runtime privilege, production migration, schema-owner registry mutation or activation is implied. The planned canonical owner remains PLATFORM_SQL_OWNED and must be registered through the governed schema process after independent review. The workbook and assessment claimed_org_id are checked as necessary scope facts, not consent or adoption authority.

Prototype requirements: exact immutable institutional association; unique approval ceremony and proposal digest; deferred same-scope kernel association (proposal first, open request created in same transaction); append-only journal with server-stamped recording time, exact event hash, terminal-transition checks, unique ceremony, per-subject row lock and compare-and-swap checkpoint. Refuse direct checkpoint edits, update/delete/truncate on history, cross-scope links and replay of competing proposals. FORCE RLS with no policies or runtime grants is deliberately inert. PGlite fixture kernel rows prove only the isolated relational behavior, not the actual kernel or native PostgreSQL acceptance.

Before real migration integration: require review of actual assessment/workbook consent and evidence custody, independently governed applicability/mandate, atomic canonical audit, native role/session authorization and concurrency, durable checkpoint export, retention/legal-hold and erasure policy. Crucially, a legitimate recourse request must be able to suppress publication promptly without waiting for a collective adoption ceremony; the structural disputed event alone is not that intake authority. No publication route exists. Do not treat historical approval satisfaction or a prototype row as sufficient authorization.

Adversarial refinement: the actual kernel's openApprovalRequest omits created_at, which defaults to now() in platform 0013. Pin the proposal using the transaction timestamp, check request absence before insertion and the open request's exact transaction timestamp at deferred commit. Check event ordering at full DB precision and serialize only the existing millisecond protocol; do not round upward into a fictional future timestamp. Added SQL/TypeScript proposal and event digest parity cases, prior-request refusal and reassigned workbook refusal. The fixture test remains unexecuted here; the environment has no PostgreSQL/PGlite/pnpm checkout and cannot reach GitHub over container DNS. Real kernel vote and live consent resolution, immutable authority/audit association, same-scope evidence custody, global lock ordering, real session/RLS grants and independent review remain required. A tenant claim is necessary but not sufficient. No journal entry is evidence of legal adoption until those conditions are satisfied.


## C01.2 continuation — current consent and recourse suppression

In the isolated SQL candidate, match the current locked workbook grant to the ceremony at proposal and at recording. The digest uses the existing institution/workbook, notice version, sorted purposes and grant timestamps contract; reject missing, withdrawn, duplicate/malformed or changed grants. This validates a necessary workbook processing condition, not a competent institutional mandate, assessment-to-workbook permission or publication consent. The strict candidate does not migrate or reinterpret legacy grants.

Reuse ue_authority_reviews for complaint, appeal and reconsideration; the current generic review register has no OCI subject binding. Add an immutable, exact same-institution review-to-subject/contested-head association in the disposable schema. A protective hold does not change the adoption journal, does not require a new collective adoption ceremony, and does not disappear on review closure or subsequent journal events. The scope root is locked to serialize protective holds with journal writes and the non-authorizing disclosure posture. A real authorized intake command must create the review and scoped hold atomically, respect actual review permissions, data minimization and audit, and defend against nuisance holds. The prototype has no hold release: design an explicit independently authorized exact-resolution ceremony rather than a closure shortcut. No external publication may ever use the posture as an allow. No runtime or system privileges or production migration.

Remaining: real session/mandate/evidence-custody resolution, atomic canonical audit and rollback proof, lifecycle/retention and independent checkpoints, protective-intake authorization, exact resolution/release, native concurrency and review. No fixture review or approval row is real institutional authority. Previous candidate 28b40155 security regression passed, full regression/Governance/GA/Trivy failed; whole application qualification remains incomplete. PGlite cases authored, not run locally (no installed engine/checkout, DNS unavailable).


## C01.2 qualification correction

Adversarial source inspection of 17f072c7 found accidental duplicated SQL definitions introduced by replacement-string metacharacter expansion. That candidate could not be treated as executable. Reconstructed from 28b40155 with literal consent and recourse insertions and verified unique named CREATE definitions before committing. The journal SQL remains isolated; no migrations or runtime privileges. Added a direct exact-SHA OCI qualification job alongside (not replacing) existing security regression, requiring all three selected suites to execute without skips and uploading a scoped receipt. A receipt, even if passing, is not native PostgreSQL or independent institutional acceptance. This correction precedes additional release/audit schema work. Current hold resolution remains unimplemented and fails closed.


## Exact-head test execution remediation

The dedicated job 156221452782 at 01c7a127 produced artifact 17366393497: all three suites failed during import, zero assertions executed, because the Next.js server-only marker throws in the Vitest environment. Mock that marker locally in each server-side test file only; production imports and boundary controls stay intact. Retain JSON receipts and add the default reporter so actual subsequent assertion or SQL failures are visible in logs. No tests passed on the failed run; new exact-head execution is required before extending the schema.


## C01.2 — tested baseline and exact recourse resolution

Dedicated CI job 156222576199 at d87719cc passed 27/27 tests in three suites, including the disposable PGlite journal. Non-skipped execution receipt passed. This evidence applies only to that SHA, not to subsequent changes, native PostgreSQL or independent review.

The isolated candidate now distinguishes a contested decision, protective hold, later dispute/reconsideration, immutable resolution proposal, separate kernel approval subject type oci_recourse_resolution and append-only release. The proposal binds the exact review, contested head, current readopted head, rationale and consent. Release requires closed review, satisfied separate approval, matching current consent and checkpoint, a later dispute followed by reconsidered adoption, and no prior release. Other holds remain independently effective. A terminal or still-disputed subject cannot be reopened through this path. The hold, proposal and release remain historical records. Disclosure posture never returns permission. The prototype deliberately has no runtime grants, no live vote/custody/audit integration, and no production migration; fixture historical approval state is not an institutional mandate. Real review closure, legitimate intake authority, actual independent votes, evidence and reasoned resolution, retention, atomic canonical audit, native concurrency and publication enforcement must still be integrated and independently reviewed. Five new adversarial cases authored; exact-head execution required. No doctrine or scoring change.


## C01.2 — evidence pins and audit transaction qualification

Exact-head a40585c8 isolated OCI suite passed 32/32 (job 156224052779), with no skips; existing R51–R55 security regression/typecheck passed too. The new isolated schema adds an immutable scoped evidence manifest binding institution/workbook/assessment/candidate and exact sorted document ID/version/content hash tuples. It reuses the canonical document table shape and current-version concept; it does NOT copy document contents, treat a digest as truth, or reuse a dependency-specific verified evidence row as a general institutional mandate. Reject empty/duplicate/unsorted or malformed manifests, missing/foreign/noncurrent versions, restricted labels, any sensitive flags or any case/document links. This initial conservative scope permits only active versioned unlinked public_internal records; real document authority, explicit institutional evidence-use approval, content-byte verification, sensitive-content review, deletion and source retention are still required. Parent locks and version reads execute on the same fixture transaction; native concurrency, complete RLS-visible link coverage, source access and global lock order must be qualified before integrating. Adoption and hold release require current evidence; a stale document must not prevent recording a protective dispute (the separate existing consent rule remains). Disclosure posture never authorizes publication.

Audit qualification composes the actual persistAtomicAudit writer with isolated event insertion and checkpoint advancement inside a Drizzle PGlite transaction in legacy and V2 modes. It exercises failure rollback and successful audit-to-event binding with fixture audit tables, NOT a live command boundary or native audit actor policy. Do not introduce a competing audit ledger. No runtime command/grant, migration or external publication. Six additional tests authored, exact-head 38-test rerun required; native PostgreSQL and independent review outstanding.


## C01.2 — reserved subject authority and native race qualification

Exact-head b743070e isolated qualification passed 38/38, job 156226372806, and existing R51–R55 security regression/typecheck passed. The evidence/audit tests exercise both audit modes on disposable fixture tables; they do not establish production actor policies.

Adversarial inspection of generic openApprovalRequest and decideApproval found that arbitrary subject_type and named approvers are otherwise sufficient to create and vote on an approval request under ordinary rules. Reserve the oci_ namespace at the existing generic writer and kernel voting boundary until a real source-bound issuance and approval policy exists. Generic names, executive mandates and high-risk thresholds alone are insufficient for an OCI institutional act. Existing non-OCI policy is unchanged. This is a fail-closed application-layer boundary, not a database physical guard or a new institutional command. The historical read-only inspector remains non-authorizing. Real activation must replace this reservation with qualified, independently reviewed subject loaders, competent institutional issuance, actual vote scope, consent and evidence-use authority, canonical audit and database physical guards. Do not bypass the reservation through direct SQL or an alternative writer.

Extracted shared disposable fixture schema and added native PostgreSQL tests under the existing native acceptance project. Four native cases exercise competing ceremonies, concurrent consent withdrawal, concurrent evidence version insertion, and denial of access to runtime/system roles. The test creates and drops only a unique scratch database, on the existing UE_AUTHORITY_PG_URL disposable CI server, and uses the same SQL candidate as PGlite. Fixture superuser activity and existing role denial do not prove deployed RLS authorization or complete combined-schema compatibility. Both PostgreSQL 15/16 matrix results are required. Two new targeted unit cases plus four native cases require fresh exact-head execution; previous 38-test proof remains tied to b743070e. No new runtime write, migration, publication, merge or independent verdict.


## C01.2 — exact-source bootstrap and native qualification recovery

At 8919a356, dedicated isolated job 156229457493 passed 40/40 tests in three suites. Both combined native PostgreSQL 15/16 jobs stopped during bootstrap with UE_V2_SOURCE_COMMITMENT_DRIFT:apps/union-eyes/lib/authority/common.ts (jobs 156229547854 and 156229547542). Bootstrap provenance also refused the committed source-plan comparison. These are actual failures, not native test passes. Do not manually refresh source hashes or bypass source commitments. Preserve the deterministic source-plan regeneration, compiled catalog overlay and transitive authority census as review candidates, with exact checkout SHA and checksums, after a failed provenance comparison. The original --self-test --check gate remains unchanged and failed on drift. Generated bytes are not acceptance evidence and must be reconciled against source and independently reviewed before committing. No new waiver or production action.

Add a dedicated OCI isolated native PostgreSQL 15/16 matrix in the existing native workflow, using synthetic service credentials, two no-login fixture roles and a uniquely owned disposable database. It executes precisely the four OCI concurrency/isolation tests, refuses skips and writes an explicitly limited receipt. The existing combined-schema matrix, source-plan proof, real authority and independent review gates are not replaced or relaxed. This isolates structural database proof from fleet bootstrap failure while retaining the failure as a programme blocker.


## C01.2 — prospective mandate source contract

At 92939061 both isolated native matrix jobs passed (15: 156231246868; 16: 156231246578); combined schema jobs failed at bootstrap. Reuse the existing authority kernel's mandate validity, membership and recusal checks in a non-authorizing prospective inspector. Proposed operation powers oci:open, oci:vote, oci:record, oci:resolve_recourse require an explicit ceremony resource and exact governing instrument digest reference, not a general office grant. No issuance rule or authority grant is added. The ceremony-based recusal check is only a prospective scope convention; eventual runtime must check actual approval request and institutional conflicts as well. A digest reference does not establish instrument applicability, issuer competence, or content custody. The inspector is not connected to any mutation, and generic OCI issuance/voting remains reserved. Five new adversarial tests are required in the exact-head isolated job. Independent review of the proposed power vocabulary and scope, canonical source loader, issuance lifecycle, physical guards and combined-schema qualification remain required.


## C01.2 — canonical read-source candidate and source drift diagnostics

At f3b9349d dedicated job 156233070672 passed 45/45 in four suites; existing security regression passed; native isolated PostgreSQL 15/16 passed jobs 156233070477 and 156233070830. Combined-schema jobs stopped at bootstrap. Provenance job 156233163769 confirmed UE_V2_SOURCE_PLAN_DRIFT; deterministic regeneration completed (783 tables, 6326 statements), but the catalog compiler launched from repository root could not resolve @/lib/cases/case-permissions. Match the existing app-directory invocation and preserve checksummed partial source-plan and overlay artifacts as they are generated. Original failing comparison remains untouched. Artifacts are candidate bytes, not an accepted plan.

The read-only mandate adapter consumes the existing transaction actor and organization GUCs, locks the exact ceremony and approval request through the existing authority read-set primitive, loads canonical membership/mandate/recusal facts using the topology-aware membership source and obtains evaluation time from the database. It refuses actor or institution mismatch, checks actual approval-request recusal and verifies both read-set bindings after fact loading. It accepts no alternative membership provider or caller-supplied clock. Scope provenance, live authenticated outer context, institutional conflict coverage, legal applicability, issuer competence and actual vote authority still require real source integration. Five new mocked-port adversarial tests are authored; they do not qualify native actor/session enforcement. No mutation/route or activation; generic OCI reservation remains. Next: reconcile generated source drift and implement an immutable scoped instrument/issuance binding with independent review before any command enablement.


## C01.2 — governing instrument and issuance-rule source pin

At 5132dc0e dedicated isolated job 156234919741 completed successfully (50-test floor; exact head). This increment adds immutable, scope-bound document/version and canonical issuance-rule identifier/version pins to the isolated SQL candidate. A separate digest captures the complete visible rule row and detects changed rule bytes. The candidate requires current admissible document metadata, exact source citation digest, active adopted issuance rule, distinct independent rule approvers, minimum two issuance approvals, acceptance, finite positive term and prospective exact OCI issuance power. The proposed oci:issue and four operation powers are not issued or activated; no actual institutional adoption or competent issuance is inferred from synthetic fixture rows. Adoption and recourse release revalidate the source pin; stale source withholds disclosure but does not eliminate protective dispute. Five additional PGlite cases authored, with existing native fixtures adapted to the same source pins. New exact-head execution required. This is not a production migration or command permission. Rule-row digest is SQL-only, not legal evidence or a byte-verified document. Actual issuance ceremony must pin the specific grant intent, holder, powers, term, authority source, independent votes and audit; generic issuance and voting remain reserved. Native lock order including real document/version and issuance writers, full schema, independent review and legal applicability remain unqualified.


## C01.2 — exact mandate issuance receipt candidate

At 9112bbe9, isolated job 156236263112 passed 55/55 across five suites, and isolated native jobs 156236263611 (15) and 156236263594 (16) passed. Combined native bootstrap failed. The new inactive candidate pins an exact immutable issuance proposal before a separate high-risk kernel approval: institution, assessment/workbook, governing instrument and rule snapshot, issuer, holder, reserved powers, single ceremony scope, grant identifier, approval identifier, exact term and approval threshold. A deferred check binds the approval to this proposal in the same transaction. A receipt compares an existing canonical mandate to the entire pinned intent, requires direct distinct recorded votes excluding issuer and holder, and exact holder acceptance. It neither creates a grant nor authorizes commands. Synthetic fixtures are not actual competent issuance, current voter eligibility, live grantor authority or legal applicability. Generic reserved OCI issuance/voting remains denied. Six additional PGlite cases are authored; native tests currently exercise existing journal races, not the new issuance races. Future work must qualify the actual issuance writer, current source/actor/recusal facts, real database guards, atomic canonical audit and acceptance receipt integration before any authorization. No production migration or activation. Source-plan recovery must complete without cancelling in-flight diagnostics; no source commitments bypassed.


## C01.2 — current issuance receipt inspection and recovered source drift

At 56221953 isolated job 156238067814 passed 61/61 across five suites; existing security regression and isolated PostgreSQL 15/16 jobs passed. Native runtime security and invitation/revocation jobs in bootstrap run 50633707315 passed, but source-plan and combined-schema bootstrap gates remain failed. Downloaded generated artifact 17368894507: all five SHA256SUMS entries verified, source-sha.txt matches 56221953511b4008a5f56b1817acd11b959345d3. The 1,834-line generated patch changes 255 source digest lines, one catalog sourcePlanDigest and three census coverage-count lines (500 to 501 guarded-with-test, 103 to 102 without; one route testFiles 0 to 1); no SQL statement changes in the patch. Candidate bytes not committed or approved. No manual source hash updates. Preserve for exact-source reconciliation and independent review.

The current receipt candidate now shares one verifier between issuance receipt recording and subsequent inspection. It binds full-precision historical times and actual vote/acceptance identities to the receipt, checks the exact institution/workbook/assessment/ceremony/holder/operation/source/mandate, requires a current instrument and active effective unexpired grant, and rejects historical receipt replay after source or grant changes. The canonical read adapter requires the exact matching receipt and rechecks the original authority lock bindings afterward; no fallback to a generic mandate. This is still a prospective read-only structural inspection on ungranted candidate schema, not an authorized command. The live source locks, real issuer competence and voter eligibility, exact physical source guards, current recusal/membership and audit need combined qualification. Five new SQL cases and two adapter cases are authored, 68-test floor. No production migration, grants, merge or independent verdict.


## C01.2 — receipt-bound recording composition

At fe618be1, isolated job 156241267425 passed 68/68 in five suites and isolated PostgreSQL 15/16 jobs 156241266795 and 156241266791 passed. Combined native bootstrap remains failed. The isolated record_bound_decision function composes the stored ceremony, exact journal subject, transaction actor/tenant, current recorder receipt, opening receipt and actual distinct direct recorded votes with current receipt validation. A conservative proposed separation policy excludes the proposer, author and voters from recording; opening and voting receipts must predate the relevant act and remain current at recording. The receipt-bound provenance row is immutable; it is not a separate audit ledger. The five additional qualification cases exercise successful recording, actor/tenant substitution, missing/changed/delegated votes, voter revocation and same-transaction canonical audit rollback. This is deliberately owner-only fixture code, not actual session authentication (GUCs are synthetic), current institutional membership/recusal for all parties, a production grant, a qualified command route or mandatory physical enforcement of every raw insert. Real approval/mandate writers, global lock ordering, native command races, canonical audit enforcement, and competent issuance must still converge. Existing raw journal helpers remain isolated and ungranted. No merge, deployment, source-plan waiver or independent verdict.


## C01.2 — mandatory canonical audit and native bound recording races

At 00c6a1c7 the dedicated 73-test gate passed (job 156243044560), and isolated native jobs 156243045187/156243045517 passed. Combined-schema jobs failed at bootstrap. The new isolated deferred constraint requires exactly one canonical audit row in the same top-level transaction after the bound recording, matching institution, actor, ceremony, action, resource type and event hash. It uses the existing canonical writer and row transaction identity; it neither creates a second audit ledger nor cryptographically revalidates the audit chain inside SQL. Missing, duplicate, wrong actor/hash and backdated entries must roll back the bound record and journal checkpoint. Four new PGlite tests and three additional native PostgreSQL cases exercise the commit guard, concurrent duplicate bound recording and concurrent voter revocation. Native test audit writes use the existing canonical writer over the same dedicated pg client. Raw journal structural fixtures remain separate and owner-only; no production grants or authenticated session authority are established. The top-level transaction identity check is deliberately not a subtransaction/savepoint qualification. Actual deployed audit author guards, application command integration, combined bootstrap and independent review remain outstanding. The recovered bootstrap source artifact is not accepted or applied in this increment. The 77-test targeted gate and seven native cases per PostgreSQL version require exact-head execution.


## C01.2 — inactive application command composition and bootstrap recovery

At 7ab5d10f, dedicated job 156244530551 passed 77/77 across five suites and expanded native jobs 156244530628/156244530549 passed their seven-case gates. Combined-schema jobs remain failed at bootstrap. The new inactive application adapter accepts only institution and ceremony identifiers, derives recorder identity and complete immutable authority scope from the transaction and stored ceremony, invokes the existing canonical mandate inspector, stages the receipt-bound recording and appends canonical audit on the same transaction handle. It returns only a staged/noncommitted result. No generic caller-supplied authority, mandate, actor, event hash or audit payload is accepted. The outer authenticated top-level transaction must propagate errors and confirm commit; no production route or privilege is added. Five mocked-port cases require new exact-head execution. Existing isolated structural and native evidence does not establish actual authority for all opening/voting actors, competent issuance or a complete deployed command boundary.

Recovered bootstrap artifact 17369512937 from exact source 00c6a1c76c8b9ec7811525b5a6f4fb7462152333. All five artifact checksums verified; the generated patch has 255 source commitment substitutions, one catalog plan digest change, and three census coverage count changes. No SQL statement changes. The expected generated Git blobs are source plan 03268e8d72465db919763d0887b790fada4fdfb5, catalog fa4c9778a846410b74385bdaac97522890e98382, census b35e5a499968defcb40070ebb84adf70589003c9. The source plan is 9,946,510 text characters; two connector create-blob attempts failed with HTTP/2 body transport errors. No generated artifact was committed, no source commitment manually accepted, and the gate remains intact. Apply the recovered patch only after checking the exact applicable source and regenerate the plan twice plus catalog and census on the actual candidate; require byte-equivalence and clean review. No merge or deployment.


## C01.3 — declared operational continuity exercise portfolio

At bdcef780, 82/82 targeted tests passed across six suites (job 156246413416); isolated native PostgreSQL and security regression passed, but combined bootstrap and source provenance remain failed. The generated source-plan reconciliation could not be uploaded through the connector (9.95 MB request transport failure); no partial provenance update or waiver. C01.3 proceeds in parallel, not as an acceptance of C01.2.

The operational campaign inspector reuses the existing dependency projection and observation engines. It pins the exact map, declared objectives, consent/authority references and scenario inventory, covers financial, technology, records, stewardship, supplier, communications and combined dependency failures, and explicitly reports zero declared coverage for absent families. Combined scenarios require at least two declared dependency domains; the inventory is not proof of exhaustiveness, legal authority or independent recovery. It separates hypothetical projections from reported measurements, retains missing/refused/non-controlled observations, and surfaces controlled reported objective misses without a composite resilience score. All-declared-objectives readings describe only the declared inventory, not institutional survival. Repeated evidence references across scenarios are conservatively refused to avoid apparent distinct exercise evidence; actual evidence content still needs human review. Sparse dependency arrays are refused and the aggregate graph is bounded at 20,000 declared edges (proposed engineering limit). The candidate limits campaigns to 32 declared scenarios and requires exact service objectives. Ten new campaign/bounds cases and eleven existing exercise cases enter the exact-head qualification gate (103 minimum). Actual consented exercises, accessibility, stored authority integration, empirical and independent acceptance remain outstanding. No changed scoring doctrine, merge or deployment.


## C01.3 — bounded hypothetical recovery sequencing

At acd8d2b3, 103/103 targeted tests passed in nine suites (job 156254512131); isolated PostgreSQL 15/16 and existing security regression passed. Combined bootstrap/source provenance remain blocked. Recovery sequencing reuses one validated dependency evaluator, preserving the existing service-only projection and hash contract. The additive resource projection makes indirect shared prerequisites visible. A pinned recovery plan declares ordered resource restorations, method references, prior steps, resource prerequisites and sequential durations. Only scenario-disabled targets can be restored, and only if their original baseline and intrinsic dependencies permit it; removing a declared outage cannot manufacture availability. Blocked/unestablished steps are not treated as completed and dependent steps remain blocked. Durations are proposed serial estimates of successful hypothetical steps, excluding time spent on unsuccessful attempts, not elapsed actual recovery or a guarantee. The plan keeps unresolved service objectives visible. Limits of 100 steps and 525600 total planned minutes are proposed engineering bounds, not OCI doctrine. Nine new cases expand the exact-head gate to 112 across ten suites. Real exercise records, evidence of independent fallback capability, actual competent authority, recovery timing, privacy and independent acceptance remain outstanding. No operational command, change of scoring, production grant, merge or deployment.


## C01.3 — reported independent stewardship succession

At 7148056a the 112-test recovery increment was still running at preparation; isolated native PG15/16 jobs 156256785492/156256785425 passed. The new succession inspector reuses exact dependency projection and portable archive byte inspection. It pins the archive, scenario, excluded incumbent roles and original provider resources, designated successor role, declared authority/consent/protocol references and service objectives. Both excluded roles and provider resources must be disabled in the scenario. All seven existing archive artifact kinds are required in this proposed full succession exercise; byte integrity is not semantic reconstruction or legal authority. Reconstruction, operation, exclusion of original dependencies, authority and interruption are separate reported observations. Synthetic/tabletop evidence cannot qualify as controlled; missing/refused evidence stays incomplete; modeled/observed contradictions are retained instead of awarding a pass. Distinct evidence references across aspects and services are a conservative candidate restriction, not proof of independence. The successor is a role dependency, never a scored individual. Ten new tests plus five existing archive cases expand the exact-head gate to 127 across twelve suites. Sparse archive coverage arrays now fail closed. Real consented handover, actual offline/provider-independent restore, competent authority, evidence quality, institutional delivery and independent review remain outstanding. No scoring, production grants, merge or deployment.


## C01.4 — canonical institutional delivery register

The twelve artifact slots and drafting/adoption responsibilities are drawn from OCI_METHOD.md §4, without changing the canonical phase sequence or imposing completion of every slot. The register binds each declared current artifact version to institution, assessment, workbook, engagement, artifact kind/id/revision, content hash and evidence bundle hash; it reuses structural decision lineage and source-reference coverage. A facilitator draft stays a draft; recorded adoption with reference gaps, decline, deferral, dispute, withdrawal and supersession are distinct. Missing artifacts remain visible, including on early exit. Governance body ratification, sponsor closure minute and institutional ownership of successor/archive artifacts are represented separately; an adopted minute alone never declares closure or stabilization, and embedding is not required. This is a read-only internal structural view, not a trusted artifact store, an actor verification mechanism, a user-facing role assignment, or an authorization to publish or close. It shows one declared current version per slot; historical version discovery, independent checkpoint pinning, content verification, actual role authority, closure content binding and scoped UX remain outstanding. The candidate bounds each slot at 1,000 events and 5,001 source rows, not canonical doctrine. Ten new tests expand the exact-head floor to 137 across thirteen suites. At preparation, the 127-test succession run was still in progress; isolated native PG15/16 succeeded. No production migration, deployment, merge or independent acceptance.


## C01.4 — closure content and honest deferral

At ca64fdd8, the targeted workflow recorded 133/137 passing, four failed assertions in the delivery register because array matching expected fewer than the twelve fixed slots. The separate security regression failed typecheck for three implicit-any callbacks in recovery sequencing. The correction preserves the twelve-slot contract and checks exact relevant slot readings, and restores typed recovery iteration after array validation. These corrections require a fresh exact-head run; neither failure is waived.

The new closure inspector binds the structured governance plan, owned deferral list, exact declared priority inventory and closure minute to their current institutional delivery records. Recorded stabilization requires an evidence reference; actual stabilization is never verified by a receipt. Each declared deferral requires a reason, role owner and valid review date, with due/overdue reviews visible but not equated to failure. Handover pins cover every currently recorded adopted slot outside the minute, with exact artifact revisions, content and decision heads. Closure cannot predate its retained adoption history. An adopted minute with reference gaps retains that limitation. Early exit remains valid without phase-three completion or mandatory embedding. Phase-three review requires every declared priority to be accounted for, rather than all to be stabilized. The declared inventory hash requires independent sourcing; content encodings pin structured documents, not arbitrary PDF bytes. No declaration is actual closure, publication or transition authority. Eleven new cases expand the targeted gate to 148 across fourteen suites. No production deployment, merge, scoring change or independent verdict.


## C01.4 — role-oriented delivery projection and bilingual panel

At c340b364, 148/148 targeted assertions passed in fourteen suites (job 156261061693); full Union Eyes typecheck and existing R51–55 security regression passed (156261061813), as did isolated native PG15/16, native runtime security and invitation/revocation races. Combined bootstrap and source provenance remain failed.

The candidate adds a read-only role-oriented delivery projection and an English/French semantic React panel. The eight orientations are facilitator, sponsor, steward, governance liaison, governance body, witness, successor and independent reviewer. They are proposed presentation defaults, not canonical additional institutional roles, assignments or grants. An explicit same-scope artifact list intersects orientation; no implicit access follows from role. Out-of-scope records are not inspected by the projection, and the minimized view contains no raw IDs, hashes, decision/evidence/authority references or personal details. A future authorized server loader must fetch only permitted rows and derive the scope independently; caller-supplied grant objects are not trusted authorization. The panel has no mutation commands, links, role switcher or live data route, and labels recorded adoption and missing evidence accurately. Four rendered jsdom tests and seven projection tests expand the exact-head target to 159 across sixteen suites. French copy is authored but requires human linguistic review; semantic markup is not accessibility conformance. No production route, grant, migration, deployment, scoring change, or independent verdict.


## C01.5 — standalone offline byte restoration

A separate Python standard-library-only restore program consumes the existing manifest contract and a separately supplied checkpoint plus JSON/base64 payload bundle. It validates the entire bounded input before creating a new private destination, refuses path traversal, conflicting paths, duplicate keys, missing/extra payloads, invalid bytes, coverage gaps and existing destinations, then writes exclusive files and rereads their digests. Its receipt is a byte-restoration result only; it never verifies semantic restoration, independent review, consent, export authority or service continuity. A trusted local output parent, independently retained checkpoint and authorized plaintext handling are explicit prerequisites. Interrupted I/O may leave partial private files without a completed receipt; no automatic deletion is attempted. Eight tests execute the copied script outside the repository with Python isolated mode and a minimal environment; cross-language manifest compatibility is exercised. The exact-head gate increases from 159 to 167 across seventeen suites. At preparation the 159-test run had not yet completed. No production export route or key/identity migration, no independent restore exercise or acceptance, no merge/deployment.


## C01.5 — independently repeatable offline readback

At c3158b4b, exact-head job 156265144336 passed 167/167 tests across seventeen suites and R51–55 regression passed (156265144691). Native runtime security and invitation/revocation jobs passed; combined source provenance, native acceptance, full regression, HTTP/browser acceptance and supply-chain gates did not pass. No release approval follows.

The additive offline verification mode reuses manifest validation and compares a quiescent restored directory with a separately retained checkpoint without the original bundle. Exact bounded directory membership and file types, payload lengths and hashes, and exact receipt values must match. It refuses symlink substitution at the destination root, payload directories and files; no writes, receipt promotion or automatic repair. The checkpoint remains externally authenticated by the institution; filesystem races and checkpoint substitution remain explicit limitations. A receipt is reproducible data, not proof of actor identity, timing, custody, semantic reconstruction or operational continuity. Seven new cases expand the exact-head target to 174. Independent institution-controlled export, key custody, encrypted transport, semantic reconstruction, actual disconnected exercise and combined-schema/source-plan qualification remain open. No scoring, production route, migration, merge, deployment or independent verdict.


## C01.5 — single-recipient institution-controlled encrypted custody

The parent 5a93cf61 readback qualification was still running at preparation.
A child feature branch preserves that exact-head run without cancellation.
The new optional POSIX path delegates encryption to the locally installed
GnuPG runtime, not a custom crypto algorithm. It binds a separately confirmed
full encryption-key fingerprint, disables automatic remote key discovery,
uses a local keyring and a bounded single-recipient integrity-protected
OpenPGP profile (AES-256 on encryption, exact decryption key and successful
MDC status on decrypt). Dedicated status and output pipes are bounded and
time-limited; human GnuPG diagnostics are not emitted. Plaintext is verified
against the independent checkpoint before encryption and again after
successful decryption, before restoration. No intermediate plaintext file,
key generation or automatic overwrite is introduced. Eleven synthetic
GnuPG integration cases cover public-only encryption and private restore,
wrong recipient, missing key, modified/truncated ciphertext, wrong scope,
plaintext substitution, overwrite refusal, invalid key pin and invalid
source commitment. A dedicated exact-head CI job refuses missing test counts.
Local GnuPG command/profile smoke test used throwaway keys; full new source
qualification is separate. Trusted local runtime/filesystem, independent
fingerprint and checkpoint authentication, institution-managed key custody,
memory/swap, plaintext-at-rest protection, actual recovery and semantic
validation, quorum, rotation, revocation and production export authorization
remain residual gates. No independent verdict, merge or production activation.


### Inherited readback gate correction

The preserved 5a93cf61 exact-head job 156278556139 executed 174 tests with 173 passing and one failed fixture (EISDIR from rmSync on an empty directory). The test had already confirmed refusal of extra files and directories, but never reached its missing-payload assertion. This child increment changes only the fixture cleanup to recursive removal of its own synthetic temporary directory; all refusal assertions and the 174-test floor remain intact. Parent R51–55 job 156278555910 passed. The corrected inherited suite and separate 11-case GnuPG gate require new exact-head execution. No previous failure is waived.


## C01.5 — bounded redundant dual-key recovery

At 98c60e82 exact-head jobs 156280541903 (174/174 across seventeen suites),
156280542020 (11/11 GnuPG cases), and 156280541684 (R51–55) passed. Combined
bootstrap/source provenance, full regression, native acceptance and
HTTP/browser acceptance still failed. The candidate extends the existing
local GnuPG profile using three nested two-key envelopes, covering all three
pairs of distinct pinned encryption fingerprints. This is not threshold
secret sharing or proof of independent custodians. A separately authenticated
catalog hash pins the full pair inventory, exact scope/coverage checkpoint and
both ciphertext commitments. Outer unwrap yields only inner ciphertext;
separate final recovery checks its hash, exact inner key, cryptographic
integrity and full independent manifest commitment before restoring.
Twelve synthetic integration cases cover all pairs with separate keyrings,
single-key refusal, incorrect outer key, duplicate keys, catalog/outer/inner
tampering, cross-scope replay, pair substitution, overwrite, missing/duplicate
pair and unverified bundle. Dedicated exact-head gate; no actual custodian,
live keys or production export. Key aliasing/common control, collusion,
plaintext creation-stage access, catalog authentication, old-copy retention,
rotation, revocation, real succession and institutional authorization remain
explicit residual gates. No scoring change, deployment, merge or independent
verdict.


## C01.5 — versioned cryptographic custody transitions

At 3d6657b0 targeted jobs 156287943869 (174/174), 156287944107 (11/11),
156287944305 (12/12) and R51–55 156287944227 passed. Combined bootstrap,
native acceptance, full regression and HTTP/browser acceptance remained
failed. New additive custody-record preparation inspects the exact three
outer envelopes and catalogue against the same content checkpoint, pins
generation, predecessor record hash, current catalog, keys, cumulative
retired fingerprints and opaque authority reference. Planned/compromise
replacement changes exactly one fingerprint; full rotation changes three;
retired keys may not reenter the same pinned lineage. Managed unwrap and
recover optionally require both a separately authenticated current record
and its hash, and refuse superseded catalogue/record/inner-envelope use
against that current pin. Legacy standalone candidate operations remain
explicitly ungoverned, not production policy. Twelve additional actual
synthetic GnuPG/record cases expand the quorum gate to 24 (209 total
targeted OCI tests). No content change, automated authority verification,
durable compare-and-swap, authenticated record publication, actual
custodian consent, enforced freshness, historical copy revocation or
separate institutional review. Independent current anchor distribution,
fork resolution, actual recovery tests before adoption, key custody
transition and retention remain mandatory external gates. No destructive
changes, scoring changes, merge or production activation.


## C01.5 — complete pinned custody lineage and fork disposition

At 74f78a03 exact-head job 156290979633 passed 24/24 quorum and rotation
cases; encrypted custody job 156290979615 passed. The inherited OCI and
R51–55 jobs were still running at preparation; a separate child branch
preserves parent diagnostics. The new candidate checks every independently
pinned history record against its exact filename/hash, single genesis,
predecessor and consecutive generation, exact key replacement and
cumulative retired-key transition. It rejects stale ancestors as current
head, missing predecessors, duplicate genesis, invalid transitions and
unresolved competing terminal heads. An optional separately authenticated
resolution must pin the entire declared inventory, chosen terminal head,
every other terminal head and opaque authority reference. A selected head
retaining a key reported compromised in any declared branch is refused.
Managed recovery can require this full-history proof at both stages; the
existing standalone modes are not policy-enforcing. Sixteen synthetic
lineage/CLI/managed-anchor tests raise the targeted inventory to 225;
separate exact-head execution required. No automatic adjudication, signer
authority, completeness beyond the trusted inventory, atomic publication,
distributed freshness, live key custody or independent verdict is claimed.
No production activation, destructive operations or canonical scoring change.


## C01.5 — institution-pinned detached signature verification

At 534b4351 exact-head jobs 156292372501 (16/16), 156292372638 (174/174),
156292372734 (24/24), 156292372791 (11/11) and R51–55 156292372857 passed.
The new optional signature tier requires the complete pinned lineage and
two distinct approved primary OpenPGP signing keys under an independently
pinned three-signer policy. It binds exact publication bytes to the content
checkpoint, policy, custody head, inventory and fork disposition, and
rejects direct fingerprint overlap with recovery keys in the declared
history. GnuPG detached verification uses a fresh local public-key home,
explicit fingerprint/digest/class checks and failure-status refusal; no
signatures are issued. Fourteen synthetic real-GnuPG tests expand the
targeted inventory to 239. The signed publication does not establish lawful
competence, independent human custodianship, key/subkey alias separation,
current revocation data or freshness; independently current policy and
publication pins, trusted runtime/clock, external key lifecycle and
publication conflict controls remain required. Legacy unsigned modes are
not authority-enforcing. No production activation, scoring change,
destructive action, independent acceptance or gate waiver.


## C01.5 — local atomic custody publication candidate

At ecc7f60c, signature job 156303629571 passed 14/14 and earlier recovery,
encryption and lineage jobs passed; inherited OCI and R51–55 were running
at preparation. A child branch preserves parent diagnostics. New signed
v2 publication pins sequence and previous publication digest. An exclusive
institution-owned SQLite journal uses BEGIN IMMEDIATE, exact independent
expected-current hash and a single append transaction, checks all retained
rows and cumulative inventory, prevents ordinary row mutation, and refuses
duplicate/stale/gapped/non-descendant adoption. Full lineage and exact
signatures are verified by the CLI before the local commit. Optional
managed recovery checks the current signed publication against the store.
Sixteen synthetic transaction tests (including concurrent competing
writers and stale database copy) and three real signature v2 cases raise
the targeted inventory to 258. The transaction tests exercise the internal
already-verified input seam; integrated real signed CLI adoption remains
to qualify. Local database trust, external checkpoint publication and
reconciliation after interrupted distribution, independent signature
retention, signer succession, distributed competing copies, recovery races,
legal competence and independent acceptance remain open. No production
activation, automatic distributed authority or scoring change.


## C01.5 — signing-policy succession candidate

At a00cb9ea, CAS job 156304834913 passed 16/16 and signature job 156304835067 passed 17/17; lineage, quorum and encryption passed. A child branch preserves parent diagnostics. The v3 dedicated handover binds outgoing and incoming policy hashes to exact publication bytes, requires both two-of-three primary signature thresholds and a changed signer set, and preserves custody head, history and resolution. Atomic adoption compares the outgoing policy to current state and disallows prior policy hash reuse. Eight synthetic transaction cases and six real-GnuPG cases raise the targeted inventory to 272. Complete signed CLI handover execution remains to qualify. Outgoing quorum loss, historical signer-key retirement beyond hash reuse, lawful authority, actual custody, external distribution, combined runtime qualification and independent review remain open. No production activation, scoring change or waiver.


## C01.5 — precommitted emergency constitutional succession

At 5a94257a, signing job 156306237195 passed 23/23 and local journal job
156306237212 passed 24/24; earlier lineage, quorum and encryption passed.
Parent inherited OCI and R51–55 were in progress at preparation; separate
child preserves diagnostics. V4 mandate registration requires ordinary,
emergency and predetermined successor two-of-three signatures on exact
bytes, pairwise disjoint declared signer fingerprints and unchanged custody
state. V5 activation requires emergency and predetermined successor signatures,
the exact immediately preceding mandate, its narrow trigger and an opaque
evidence reference. A local atomic event checks prior policy, exact mandate
and state, no replay or policy hash reuse. An intervening publication expires
the mandate; this deliberate bounded profile does not cover standing mandates.
Eleven synthetic journal cases and seven real-GnuPG cases raise targeted
inventory to 290. Full signed CLI integration, evidence-resolved competent
authority, actual quorum loss, signer-key retirement beyond policy hash,
distribution, institutional continuity and independent review remain open.
No production activation, canonical change or gate waiver.


## C01.5 — bounded standing constitutional mandates

At 632e4fc4, exact-head signature 30/30, journal 35/35, inherited OCI
174/174, encrypted custody, quorum, lineage and R51–55 all passed.
V6 standing registration/renewal binds an exact prior mandate and an
inclusive event-count expiry within 32 publications; three separate
two-of-three policy quorums are required. V7 signed suspension/revocation
and V8 activation are same-current-state events; v8 requires the exact
active mandate, current predecessor and designated emergency/successor
policies. Routine publication preserves mandate state; policy succession
or activation invalidates it. No unsigned resume or silent legacy
replacement. Twelve synthetic journal cases and four real-GnuPG cases
raise the targeted inventory to 306. Event-count expiry does not prove
calendar freshness. Integrated real signed CLI lifecycle, verified
constitutional competence and trigger evidence, distribution/reconciliation,
historical signer retirement and independent acceptance remain open.
No production activation, canonical doctrine change or waiver.


## C01.5 — distributed checkpoint comparison

At e3267633 all seven targeted jobs passed (306 OCI tests). Added read-only pinned snapshot comparison and ten synthetic cases (316 targeted inventory). Exact ordered histories distinguish equality, prefixes and forks, with no automatic adoption. Signed event transport, historical signature replay, independent anchor distribution, adjudication and integrated qualification remain outstanding. No production activation or waiver.


## C01.5 — portable signed journal replay candidate

At 90ca85cc all seven targeted jobs passed (316 OCI tests). Replay now consumes a bounded exact directory transport, independently pinned index/genesis/final anchors, full lineage and role signature evidence for every event. A private new journal is constructed through the same verified adoption path; optional local prefix check refuses divergence; no overwrite. Eight real GnuPG integration cases (including CLI, dual-policy succession, tamper and no-clobber) bring the targeted inventory to 324. Historical-time signature qualification, automated evidence export, complete emergency CLI replay, external anchor authentication, distribution, fork resolution and independent acceptance remain open. No production activation or waiver.


## C01.5 — transactional evidence retention and transport generation

At 68b8701b all seven targeted jobs passed (324 OCI tests). Normal publish snapshots the exact inputs before verification; publication and bounded immutable evidence rows commit together. Replay also retains original evidence. Export reads a pinned snapshot, rejects missing or altered retained bytes, creates an exclusive directory and writes the index last. Eight additional real-GnuPG/integration cases (332 targeted inventory), including normal CLI publication, roundtrip after loss of source transport, evidence-insert rollback and no-clobber. Legacy evidence gaps require verified reconstruction. Export authorization, historical-time validation, emergency lifecycle integration, external checkpoints, fork adjudication, power-loss qualification and independent acceptance remain open. No production activation or waiver.


## C01.5 — local sovereign release authorization candidate

At 8fc5692f, 50/50 cryptographic/evidence cases and custody, lineage, CAS jobs passed; inherited governance/R51–55 running at preparation. Exact complete-package digest compared to retained evidence; current policy signs recipient, purpose, scope, authority reference and current publication. Local immutable registration and revocation, independent package and current state inspection, ten additional real-GnuPG cases (342 targeted inventory). Revocation registry is local and not included in journal replay; no distributed freshness, recipient control, legal authority, encryption or actual disclosure. No production activation or waiver.


## C01.5 — recipient-bound encrypted release preparation

At 554efc0d all seven targeted jobs passed (342 OCI tests). Current signed local grant and exact retained transport snapshot verified under a write lock before exclusive ciphertext creation. Exact primary encryption fingerprint, public-only single-key ring, bounded in-memory envelope and existing GnuPG profile. Six real cryptographic cases (348 targeted inventory) include roundtrip, wrong key, secret material, revocation, no-clobber and altered transport. Recipient-side verified opening, subkey profile, distributed revocation, historical-time validation, external authority and independent qualification remain open. No production activation or transfer.


## C01.5 — verified recipient-side opening

At 47a83af6 all seven targeted jobs passed (348 OCI tests). Open-release verifies exact ciphertext/recipient/grant/genesis/terminal pins, the signed grant and complete package commitment, then replays the full journal in private staging before exclusive candidate output. Eight real integration cases (356 targeted inventory), including sender database and transport loss, wrong pins/purpose, no-clobber and CLI. No release registry adoption, distributed freshness, trusted historical time, legal authority or production activation. Decrypted staging requires protected storage; cleanup is not secure erasure. Independent acceptance remains outstanding.


## C01.5 — recipient staging repair and signed cumulative revocation snapshots

At f443edd4 six jobs passed and signature suite ran 74 tests with three failures/errors caused by missing recursive staging parent creation. Fix f04acb82 creates validated parents; exact-head requalification required. Added unsigned current-registry snapshot preparation and mandatory independently pinned signed snapshot verification for open-current-release. Scope/epoch, sequence, predecessor, cumulative grants/revocations and current grant disposition are checked; historical candidate mode remains unqualified. Seven additional real/integration cases (363 targeted inventory). No automated distribution, external freshness proof, fork adjudication, legal activation or production transfer. Prior independently authenticated pin is an explicit trust assumption.


## C01.5 — distributed constitutional fork adjudication candidate

At e8c8609e the dedicated 81-case signature job passed along with quorum, encryption, lineage and CAS; inherited governance and R51–55 still running at preparation. Added independently replayed two-branch adjudication dossier with exact package/terminal pins, common nonempty prefix, separate pre-established adjudicator policy/mandate, disjoint declared historical fingerprints and refusal of selected compromised recovery keys. Both journals and signed decision preserved; no automatic adoption or release-state merge. Seven real GnuPG integration cases raise targeted inventory to 370. Actual convergent authority event, all-branch inventory completeness, release reconciliation, historical key retirement/time and independent acceptance remain open. No production activation or waiver.


## C01.5 — governed post-fork convergence charter

At 5587aca2 all seven targeted jobs passed (370 OCI tests). Added converge-fork: replays both branches and adjudication, checks independently pinned signed branch revocation snapshots, binds union of declared grant hashes, known historical signing/recovery retirement and selected custody state, requires fresh disjoint new policy and adjudicator/new-policy signature quorums on exact charter. Eight new integration cases (378 targeted inventory). Candidate dossier only; no automatic activation, obligation resolution, grant enforcement or distributed freshness claim. Activation protocol, all-branch completeness, historical signer retirement enforcement/time and independent acceptance remain open.


## C01.5 — constitutionally governed local authority epoch candidate

At 3926b7ab all seven targeted jobs passed (378 OCI tests). Added create-authority-epoch, with independently reverified convergence dossier, exact new-policy signed epoch genesis and immutable charter/genesis boundary. Enforces known prior-key retirement across subsequent signing roles and new/active recovery records at append and structural replay. Reserved genesis marker refused by legacy journal. Standard export refuses epoch store pending dedicated portable profile; no grant/mandate imports. Eight new integration cases (386 targeted inventory). No external activation, legal authority or distributed freshness; local trusted filesystem, historical-time validation, general retirement accumulation and independent acceptance remain outstanding.


## C01.5 — portable constitutional epoch replay candidate

At 423791bd all seven targeted jobs passed (386 OCI tests). Dedicated epoch export requires exact constitutional/genesis/terminal pins and retains evidence; dedicated replay re-verifies all original convergence proofs and reconstructs genesis plus subsequent events under local retirement restrictions. Optional same-epoch prefix verification, legacy downgrade refusal, exclusive dossier and no sender epoch database dependency. Eight integration cases (394 targeted inventory). Original convergence inputs must accompany the separate epoch transport; no authorization, release-state migration, global activation, historical-time proof, continuous retirement accumulator or independent acceptance. No production change or waiver.


## C01.5 — continuous epoch fingerprint retirement

At 884a93f7 all seven targeted jobs passed (394 OCI tests). Epoch journal reconstructs active, reserved and cumulatively retired fingerprint sets at append and replay, including ordinary succession, emergency activation, abandoned/revoked/expired reservations and custody retirements. Prevents new policy hash or cross-role recovery bypass. Six additional real GnuPG integration cases (400 targeted inventory). Legacy non-epoch journal remains unchanged; primary fingerprint equality only, subkey aliases and historical-time proof remain outstanding. No production activation or waiver.


## C01.5 — known public-key identity equivalence

At 764eff19 dedicated 118-case signature qualification passed; inherited governance jobs still running at preparation. GnuPG public-only keygrip and primary/subkey ownership inventory, all declared signer presence, cross-bundle alias and reparenting refusal, known cross-role checks during epoch replay and recipient encryption. Six new cases (406 targeted inventory), including real recovery subkey of a signer and deterministic collision cases. Missing historical recovery public material and pre-epoch aliases outside supplied rings are not proven distinct; complete signed identity evidence, historical-time proof and independent acceptance remain open. No production change or waiver.


## C01.5 — signed complete declared recovery identity evidence

At a6bf2a8c all seven targeted jobs passed (406 OCI tests). Added custody v2 exact bounded public recovery metadata, cumulative active/retired coverage, three distinct primary families, no version downgrade and cross-role checks. Convergence charter v2 independently recomputes complete declared branch recovery identities and exact inventory; strict epoch seeds retained aliases and requires v2 new custody records. Six integration cases (412 targeted inventory). Legacy v1 remains incomplete, no proof of human independence, possession, encryption capability, historical time, hidden branches or external authority. No production change or waiver.


## C01.5 — synthetic recovery capability challenge

At c361c0e4 dedicated 130-case signature suite passed; inherited governance jobs running at preparation. Added fresh random encrypted challenge for all three exact recovery pairs against independently pinned current publication and v2 custody evidence. Separate outer/inner decryption, exact response commitments, no private-key sharing, bounded exclusive receipt. Eight new real-GnuPG cases (420 targeted inventory), including sign-only key, wrong key, missing/swapped response and wrong pins. Trusted challenger can know plaintext; no proof of distinct humans, trusted time, global single use, actual archive recovery or authority activation. No production change or waiver.


## C01.5 — governed recovery exercise acceptance

At 202a6f00 six jobs passed including the 138-case signature suite; R51–55 still running at preparation. Added current-quorum signed local chained exercise acceptance, exact evidence reconstruction and preservation, single-use challenge hash/ID/exercise reference, CAS and current-only inspection. Eight real integration cases (428 targeted inventory). Publication change invalidates current qualification. Local-only register; portable reconciliation and independent operational review, actual archive recovery, trusted time and distributed single-use remain outstanding. No production change or waiver.


## Integrated closeout engineering batch

At 1429766b six jobs passed including 146-case signature suite; final inherited contract job running at preparation. Implemented portable independently verified exercise sidecar, three-restoration byte qualification, bounded segmented transport and RFC3161 evidence timestamp verification primitive; added six cases (434 targeted inventory). These are candidate controls, not closure of integrated epoch disclosure, historical key validity or journal capacity. External acceptance remains mandatory. See integrated closeout matrix for explicit remaining work and nonclaims.


Integrated batch addition: self-contained epoch constitutional package, signed exact segment scope/recipient authorization and signed revocation check; bounded encrypted header and segments, independent receiver replay, known recipient-role separation. Three real integration cases (437 targeted inventory). No transfer, global freshness, live grant registry adoption or external acceptance.


Integrated batch qualification additions: real synthetic RFC3161 TSA, timestamp-bound signature-set verification and actual three-pair encrypted archive restoration after original bundle deletion. Three additional cases (440 targeted inventory). Timestamp validation is bounded to supplied historical metadata and independently pinned trust; no compromise/authority truth or current validity. Full live journal rollover and independent operational acceptance remain open.


## Integrated closeout follow-through

At d2c5f224 all seven jobs passed (440 targeted OCI tests; run 50706177868). Added signed exercise-register adoption to an exclusive pinned journal copy, exact prefix and current policy verification, independent receiver current revocation chain, and nonmutating capacity reporting. Seven additional cases (447 candidate inventory). Live capacity rollover and external adoption remain outstanding; no destructive operation or authority waiver.


## Storage-generation rollover candidate

At 396dfb84 six jobs including 165-case signature suite passed at preparation; inherited UI contract pending. Added signed first-generation rollover from a fully replayed original epoch with pinned exact prior database, complete archived proof, retirement/identity continuity, separate signed genesis and fresh bounded journal. Prior grants/mandates/exercises invalidated in the new candidate, archived rather than destroyed. Five additional cases (452 targeted inventory). Repeat rollover, rolled-epoch sealed disclosure, external activation, auxiliary archive verification and live replica switch remain open. No production change or waiver.


## Multi-generation constitutional replay and disclosure

Added exact rolled-epoch package profile, bounded recursive verification to original fork convergence, second rollover and same recipient-bound seal/open path including independently pinned current revocation. Five additional integration cases (457 targeted inventory). Eight-generation recursive bound and existing segment/byte limits intentionally enforced. No claim of unlimited rollover, historical auxiliary registry acceptance, external freshness, or live replica activation. Prior exact-head CI was still running at preparation; confirm before reporting qualification.


## Local governed generation activation and historical exercise review

At ee69aef2 all seven jobs passed (457 targeted OCI tests). Added signed successor record and atomic old-generation fencing, same-directory snapshot locks, complete successor package replay, independent root-to-terminal resolution and historical exercise proof requalification. Six additional cases (463 targeted inventory). No external activation or distributed exclusivity; old offline copies and out-of-band private-key operations cannot be remotely fenced. Candidate must be held privately before switch; full release/adoption auxiliary proof audit and portable routing evidence remain open. No production change or waiver.


## Portable routing and historical auxiliary reconciliation

At 67bfc3f3 all seven jobs passed (463 targeted OCI tests; run 50709329895). Added portable signed root-to-terminal generation route, independent recursive constitutional replay and exact predecessor archival hash checks, plus pinned historical registry inventory and full retained release/revocation, exercise and adoption proof verification. Seven additional cases (470 targeted inventory). Historical successor SQLite bytes/original switch-time package, global registry completeness, epoch disclosure registry outside retained legacy rows, distributed exclusivity and external acceptance remain unproven. No production activation or waiver.


## Monotonic replica observation candidate

Added local signed read-only replica observation witness with current quorum plus distinct primary replica possession proof, complete package/route replay, immutable CAS chain and prefix/divergence classification. Five additional cases (475 candidate tests). No distributed writer authorization, remote fencing, global freshness, historical witness proof replay or external acceptance. Previous exact-head qualification must be checked before publication of candidate.


## Portable witness replay and conflict containment

Historical reconciliation 7d81caba passed seven jobs (470 targeted tests). 5412d998 advanced to release candidate for qualification. Added complete historical witness proof replay from hash-addressed package/route vault, exact portable registry reconstruction and independently pinned immutable divergent observation quarantine; freeze further admission, preserve comparison, no automatic winner or unfreeze. Six additional cases (481 targeted inventory). Separate evidence vault required; no global freshness, write authorization, distributed consensus or institutional acceptance. Previous candidate CI must finish before advancing branch.


## Independent replica conflict adjudication candidate

5412d998 passed all seven qualification jobs (475 targeted tests). 023a9996 advanced for exact-head qualification. Added independent-quorum disposition of a cryptographically replayed quarantine, exact signed branch/common prefix/selection, conservative panel identity separation and archived prior replica admissions. Five additional cases (486 targeted inventory). Both histories remain preserved and quarantine unchanged; no new witness activation, substantive convergence, distributed writer authority or external mandate acceptance. Prior candidate CI must finish before branch advance.


## Routing-only post-adjudication witness succession candidate

023a9996 passed all seven jobs (481 targeted tests), fffb038e advanced for qualification. Added independently panel-signed successor boundary, exact selected route and fresh governance/replica-signed genesis, cumulative prior replica identity refusal under independent succession pin, exclusive preserved old adjudication and new witness. Five additional cases (491 targeted inventory). Ordinary successor export refuses rather than strip boundary; generalized successor transport, substantive convergence and distributed write authority remain open. No external activation or waiver.


## Portable successor witness history candidate

fffb038e passed seven jobs (486 targeted tests); 11bed553 advanced for exact-head qualification. Added dedicated successor transport/export/replay retaining succession boundary, revalidating complete original adjudication and fresh genesis, exact suffix and optional quarantine replay. Five additional cases (496 targeted inventory). Independent predecessor transport/vault and signed original inputs still required. Ordinary witness export still refuses successor. No repeat successor adjudication, substantive constitutional convergence, distributed write authority or external acceptance. Prior exact-head CI must finish before branch advance.
