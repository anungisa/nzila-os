# OCI design-input register for CIVIC / CLEAR / SAGE Phase 0

**Record:** OCI-CIVIC-DESIGN-INPUT-2026-12-24  
**Repository:** [anungisa/nzila-os](https://github.com/anungisa/nzila-os)  
**Default branch inspected:** `main` at `30a11767d8b8c61f191faeb8429724884b77faa4`  
**Inspection date:** 2026-12-24  
**Inspection method:** read-only `gh` / GitHub API. No checkout, merge, comment, review, or other mutation of PRs #6–#25.  
**Scope:** OCI half of Phase 0. Union Eyes implementation was not edited. `C:\APPS\nzila-os` was not changed. Nothing was committed, pushed, or deployed.

## Authority statement

**PRs #6 through #25 are open draft pull requests. They are not merged. They are not production authority. They must not be imported as Union Eyes runtime into SAGE.**

These drafts are recorded here as **design input only**. Their source, tests, candidate documents, and reported CI notes describe intended invariants. They do not establish shipped behaviour, institutional acceptance, CIVIC runtime authorization, or a SAGE implementation licence.

CIVIC/SAGE later work must **match the invariants**, not copy Union Eyes modules, `apps/union-eyes` paths, workbook engines, ICRA surfaces, or `scripts/oci` candidate tools into SAGE as if they were a live product runtime.

On `main` today:

- Canonical OCI method authority is present.
- The continuity-ceiling candidate files from these drafts are **absent**. `docs/oci/continuity-ceiling-review-candidate.md`, `docs/oci/offline-restoration-candidate.md`, `docs/oci/integrated-closeout-acceptance-matrix.md`, `scripts/oci/offline-restore.py`, and `scripts/oci/writer-fencing.py` are not on `main`. `scripts/oci` does not exist on `main`.

## What is already on anungisa `main` for OCI method authority

These files are current repository authority. They are independent of the unmerged OCI drafts.

### `docs/oci/OCI_METHOD.md`

- Blob SHA `f3203b2110678d675271033e087d34a8a884ff32`.
- Canonical single method file. Method version 1.1, effective 2026-08-31.
- OCI means **Organizational Continuity Intelligence**. That is the one expansion.
- Five phases, one clock: Recognition, Mapping, Stabilization, Infrastructure, Intelligence.
- Public-service presentation: CIVIC by Nzila is framing; CLEAR is evidence-discipline articulation. **CIVIC/CLEAR are not a second method.**
- Facilitator drafts; the institution adopts or declines. A draft is not a finding until adopted.
- Honest deferral is a successful outcome. Pretending to stabilise what was not stabilised is a method violation.
- Anti-surveillance: no individual scores, no behavioural inference, no ranked institutional comparisons.
- Reviewer-led computation: computational support never produces institutional output without a named human reviewer.

### `docs/CIVIC_OCI_ALIGNMENT.md`

- Blob SHA `df88be89bdb548fbb8a1c06313894766b7071f79`.
- Canonical positioning doctrine, version 1.0.0.
- One-line rule: CIVIC is the public-service front door for OCI. It is a positioning and framing layer, not a fork of the methodology, not a different product, and not a competing scoring system.
- CLEAR is the public-service articulation of the OCI evidence discipline.
- Frozen across CIVIC, CLEAR, OCI, and OCRA: five scoring dimensions, weights, composite, five maturity bands, fairness rule, one universal 0–100 scale, anti-surveillance, five-layer AI boundary, observatory rules, and human review as authoritative.
- **Nothing in CIVIC or CLEAR introduces a new number, band, or ranking beyond what OCI/OCRA already computes.**
- Additive framing is allowed. Additive metrics are not.

### `packages/oci-confidence`

Present on `main` as `@nzila/oci-confidence` `0.1.0`, private, platform-core, experimental.

Contents:

- `README.md`
- `package.json`
- `package.meta.json`
- `tsconfig.json`
- `vitest.config.ts`
- `src/confidence-model.ts` and test
- `src/confidence-decay.ts` and test
- `src/stability-engine.ts` and test
- `src/confidenceContracts.ts`
- `src/confidenceVisualModel.ts`
- `src/data-completeness.ts`
- `src/interpretive-cautions.ts`
- `src/index.ts`

This package is OCI runtime **confidence infrastructure**: sample-size-aware and decay-aware confidence envelopes, longitudinal stability classification, completeness cautions, and procurement-safe visual structures. Confidence states never imply probability and never imply ranking. It is not a CLEAR score, not a CIVIC score, and not a SAGE score.

### Doctrine rule: OCI remains the one method; CLEAR must not add a score

Binding sources already on `main`:

1. `docs/oci/OCI_METHOD.md` — CIVIC/CLEAR are not a second method.
2. `docs/CIVIC_OCI_ALIGNMENT.md` — CIVIC/CLEAR do not replace OCI, OCRA, or the frozen scoring core; they introduce no new number, band, or ranking.
3. `docs/public-service/clear-method-canonical.md` — CLEAR does not introduce new scores, bands, or rankings; CLEAR does not score, rank, or rate people, groups, or institutions.
4. `governance/foundations/civic-oci-doctrine.contract.json` — `canonicalMethod` is `OCI`; CIVIC is the public-service front door; CLEAR is the public-service articulation of OCI evidence discipline. Machine enforcement exists to prevent CIVIC or CLEAR from silently becoming a competing method.
5. `docs/oci/CIVIC_OCI_DOCTRINE_INTEGRITY.md` — CIVIC is not an independent method or scoring system; CLEAR is not a competing method.

Phase 0 consequence for CIVIC/SAGE: keep OCI as the one method. CLEAR may organise evidence, confidence, uncertainty, and human review. CLEAR must not add a score, band, ranking, or parallel assessment engine. SAGE may later host governed evidence and decision workspace behaviour. SAGE must not become a second OCI method or a second scoring core.

Related accepted product ceiling, used only as context and not as a substitute for the files above: OCI remains the one underlying method; CLEAR never adds scores or rankings as product shortcuts.

## Stack topology of the unmerged drafts

All twenty PRs are `OPEN` and `isDraft: true`. None has `mergedAt`.

```
main
 └─ #6  feat/oci-continuity-ceiling
     └─ #7  feat/oci-encrypted-custody
         └─ #8  feat/oci-custody-lineage
             └─ #9  feat/oci-authority-publication
                 └─ #10 feat/oci-signing-succession
                     └─ #11 feat/oci-emergency-mandate
                         └─ #12 feat/oci-sovereign-release
                             └─ #13 feat/oci-replica-witness-candidate
                                 └─ #14 feat/oci-recursive-witness-candidate
                                     └─ #15 feat/oci-constitutional-reconvergence
                                         └─ #16 feat/oci-reconverged-epoch-genesis
                                             └─ #17 feat/oci-reconverged-recovery-exercise
                                                 └─ #18 feat/oci-portable-reconverged-recovery
                                                     └─ #19 feat/oci-recursive-recovery-portability
                                                         ├─ #20 feat/oci-distributed-writer-fence
                                                         └─ #21 feat/oci-quorum-writer-fencing
                                                             └─ #22 feat/oci-anchored-voter-reservations
                                                                 └─ #23 feat/oci-threshold-guardian-reservations
                                                                     └─ #24 feat/oci-guardian-membership-transition
                                                                         └─ #25 feat/oci-recursive-guardian-membership
```

`#20` and `#21` are sibling drafts on the `#19` head. Later SAGE matching must not treat either sibling as merged parent of the other.

Each later PR’s GitHub file list is the **delta against its stacked base**, not the cumulative tree. Invariants below are taken from PR titles, bodies, and candidate documents on those draft heads. They remain design input.

## Per-PR register

### PR #6 — OCI continuity ceiling — evidence integrity and truthful reporting

| Field | Value |
| --- | --- |
| Number | 6 |
| Title | OCI continuity ceiling — evidence integrity and truthful reporting |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-continuity-ceiling` |
| Head SHA | `5a93cf612151473f05b9bc22c4d7d1b078a6b218` |
| Base | `main` |
| Files | 76 changed; +7978 / −147 |
| URL | https://github.com/anungisa/nzila-os/pull/6 |

**Files touched, high level.** Union Eyes OCI/workbook/ICRA candidate code and tests; isolated qualification SQL under `apps/union-eyes/db/qualification`; institutional mandate, approval, access, decision-binding, and recording adapters; decision-lineage and recommendation-candidate traceability; continuity, archive, restore, succession, exercise, delivery, and closure engines; bilingual delivery panel; UE CI workflows; candidate docs `docs/oci/continuity-ceiling-review-candidate.md`, `docs/oci/continuity-ceiling-qualification-register.md`, `docs/oci/offline-restoration-candidate.md`; `scripts/oci/offline-restore.py`.

**Invariant CIVIC/SAGE must later match.** Evidence used for a decision must be immutable after validation, scoped to the assessment, and reconstructable without inventing missing narrative. A computed recommendation is not an adopted finding. Draft, adopt, decline, dispute, supersede, withdraw, and correction history stay distinct, each bound to authority, scope, and version. Institutional acts require a competent mandate and governing instrument; purchase tier, steward role, platform staff, workbook claim, or authentication cannot substitute. Exercise outcomes stay descriptive and non-scoring. Offline restore may prove byte integrity against an independently held checkpoint; byte equality is not semantic restoration, legal authority, or operational continuity. Reports must label guidance, estimates, unknown coverage, and unadopted drafts truthfully. No new score.

Primary groups: **evidence integrity**, **truthful reporting**, **mandate binding**, **decision lineage**, **succession**, **custody/restore**.

Draft body records: no scoring/schema/P5/commercial changes claimed as production; no merge; no current-head qualification claim; independent review outstanding.

### PR #7 — OCI C01.5 — institution-controlled encrypted offline custody candidate

| Field | Value |
| --- | --- |
| Number | 7 |
| Title | OCI C01.5 — institution-controlled encrypted offline custody candidate |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-encrypted-custody` |
| Head SHA | `74f78a0322722b69d370456224c5260f9baff9fb` |
| Base | `feat/oci-continuity-ceiling` |
| Files | 8 changed; +1066 / −8 |
| URL | https://github.com/anungisa/nzila-os/pull/7 |

**Files touched, high level.** `scripts/oci/offline-quorum.py`, `offline-restore.py`, custody/quorum tests; restoration candidate docs; one UE restore test; UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Offline custody is institution-controlled. Encryption uses independently authenticated recipient fingerprints. Nzila does not receive private keys. The content checkpoint remains independently held and is not derived from the archive under restore. Encryption does not authenticate the sender or authorise disclosure. Two-of-three recovery, if used, requires actually separated key custody.

Primary group: **custody/restore**. Supporting: **evidence integrity**.

### PR #8 — OCI C01.5 — pinned custody lineage and explicit fork disposition

| Field | Value |
| --- | --- |
| Number | 8 |
| Title | OCI C01.5 — pinned custody lineage and explicit fork disposition |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-custody-lineage` |
| Head SHA | `ecc7f60c55eca872fca4cae27004de578cf4158e` |
| Base | `feat/oci-encrypted-custody` |
| Files | 7 changed; +658 / −0 |
| URL | https://github.com/anungisa/nzila-os/pull/8 |

**Files touched, high level.** `scripts/oci/custody_signatures.py`, `offline-quorum.py`, lineage/signature tests; restoration and review candidate docs; UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Every declared custody-history edge is validated. Unresolved competing heads are refused. Fork disposition is independently pinned and exact. A selected head that retains keys reported compromised is refused. History is complete; a convenient subset is not a lineage.

Primary groups: **custody/restore**, **evidence integrity**.

### PR #9 — OCI C01.5 — local atomic signed authority publication candidate

| Field | Value |
| --- | --- |
| Number | 9 |
| Title | OCI C01.5 — local atomic signed authority publication candidate |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-authority-publication` |
| Head SHA | `a00cb9eaa8c030088c1dd3fba51a919e3fdc56e5` |
| Base | `feat/oci-custody-lineage` |
| Files | 8 changed; +390 / −9 |
| URL | https://github.com/anungisa/nzila-os/pull/9 |

**Files touched, high level.** `scripts/oci/custody_publication.py` plus signature/quorum updates and tests; candidate docs; UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Authority publication is signed, sequenced, and bound to the previous digest. Local append is atomic compare-and-swap. Inventory continuity is complete. A later recovery check may verify the current store; a generated receipt is not external authority. Signing succession and external anchor distribution remain separate later gates in the draft itself.

Primary groups: **custody/restore**, **writer fencing**, **evidence integrity**.

### PR #10 — OCI C01.5 — dual-policy signing authority succession

| Field | Value |
| --- | --- |
| Number | 10 |
| Title | OCI C01.5 — dual-policy signing authority succession |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-signing-succession` |
| Head SHA | `5a94257aaa8d08cd92e09e2d5c1c7b1c05c88dcd` |
| Base | `feat/oci-authority-publication` |
| Files | 8 changed; +184 / −17 |
| URL | https://github.com/anungisa/nzila-os/pull/10 |

**Files touched, high level.** Publication, signature, and quorum scripts plus tests; candidate docs; UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Signing-policy succession requires both the outgoing and incoming policy thresholds on the same exact publication, the same custody head and inventory, and an atomic policy change. Reuse of a previous policy hash is refused. Overlapping signers do not prove four independent people. Loss of quorum fails closed. There is no emergency bypass in this increment.

Primary groups: **succession**, **mandate binding**, **custody/restore**.

### PR #11 — OCI C01.5 — precommitted emergency constitutional succession

| Field | Value |
| --- | --- |
| Number | 11 |
| Title | OCI C01.5 — precommitted emergency constitutional succession |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-emergency-mandate` |
| Head SHA | `8fc5692f8fd4fc72721b423f1acf51fa966136e6` |
| Base | `feat/oci-signing-succession` |
| Files | 8 changed; +1218 / −31 |
| URL | https://github.com/anungisa/nzila-os/pull/11 |

**Files touched, high level.** Publication, signature, and quorum scripts plus tests; candidate docs; UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Emergency authority is a precommitted mandate, not an administrator override. Ordinary, emergency, and predetermined successor quorums sign with pairwise disjoint primary fingerprints. One-use activation requires the exact mandate, unchanged custody state, the designated successor, and emergency signatures. An intervening publication invalidates the mandate. Cryptography does not prove quorum loss; the institution’s independent trigger determination remains required. Prior policy hashes cannot be reactivated.

Primary groups: **mandate binding**, **succession**.

### PR #12 — OCI C01.5 — scoped sovereign release authorization candidate

| Field | Value |
| --- | --- |
| Number | 12 |
| Title | OCI C01.5 — scoped sovereign release authorization candidate |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-sovereign-release` |
| Head SHA | `225c45486a7acba85c061d30d0bee45e3bd22c14` |
| Base | `feat/oci-emergency-mandate` |
| Files | 9 changed; +6135 / −56 |
| URL | https://github.com/anungisa/nzila-os/pull/12 |

**Files touched, high level.** New `scripts/oci/continuity-closeout.py`; large updates to quorum, publication, and signature scripts; closeout acceptance matrix introduced; restoration/review docs; UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Release of retained evidence is a scoped, current-policy signed authorization naming recipient and purpose. The transport commitment is exact. Grants and revocations are inspectable and immutable in the local registry. Release is not transmission, encryption, consent, or legal authority. A later independent pin cannot be replaced by a sender receipt.

Primary groups: **mandate binding**, **custody/restore**, **evidence integrity**.

### PR #13 — OCI C01.5 — successor conflict adjudication and cumulative exclusions

| Field | Value |
| --- | --- |
| Number | 13 |
| Title | OCI C01.5 — successor conflict adjudication and cumulative exclusions |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-replica-witness-candidate` |
| Head SHA | `8f233405c8ea17e1a959df854b6dbd63c8ff35f4` |
| Base | `feat/oci-sovereign-release` |
| Files | 4 changed; +202 / −23 |
| URL | https://github.com/anungisa/nzila-os/pull/13 |

**Files touched, high level.** `scripts/oci/continuity-closeout.py`, custody-signature tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** A quarantined successor is adjudicated, not silently chosen. Later successor admissions inherit authenticated panel exclusions. Complete predecessor replay, independently pinned successor transport, exact signed inherited exclusions, and a fresh independent panel are required. Prior panel identity families stay excluded. Quarantine is contained; it is not cleared by picking a winner.

Primary groups: **succession**, **evidence integrity**.

### PR #14 — OCI C01.5 — bounded recursive witness succession and operator manifest

| Field | Value |
| --- | --- |
| Number | 14 |
| Title | OCI C01.5 — bounded recursive witness succession and operator manifest |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-recursive-witness-candidate` |
| Head SHA | `75f037a0c7eefecd6f134ab046285c7601458455` |
| Base | `feat/oci-replica-witness-candidate` |
| Files | 4 changed; +259 / −23 |
| URL | https://github.com/anungisa/nzila-os/pull/14 |

**Files touched, high level.** Closeout script, signature tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Recursive witness succession is bounded, generation-bound, and cycle-refusing. Inherited identity exclusions travel with the successor. Original replica reuse is refused. Operator replay uses an independently pinned manifest with explicit relative evidence paths; path escape and wrong pins fail closed. Duplicate succession is refused.

Primary groups: **succession**, **evidence integrity**.

### PR #15 — OCI C01.5 — signed constitutional reconvergence charter

| Field | Value |
| --- | --- |
| Number | 15 |
| Title | OCI C01.5 — signed constitutional reconvergence charter |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-constitutional-reconvergence` |
| Head SHA | `9dfec887dc781fe306d2d313e5650a2e54a11b33` |
| Base | `feat/oci-recursive-witness-candidate` |
| Files | 4 changed; +234 / −8 |
| URL | https://github.com/anungisa/nzila-os/pull/15 |

**Files touched, high level.** Closeout script, signature tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Substantive reconvergence verifies both divergent publication and witness histories, independently signed adjudication, both branch-signed registry snapshots, exact known grant inventory, selected custody/history/resolution, and cumulative prior authority exclusions. Independent adjudicator signatures and a fresh incoming quorum are both required. Quarantine is preserved. Prior mandates, releases, exercises, and replicas are invalidated in the charter. A charter is not a new epoch journal or writer authority.

Primary groups: **succession**, **decision lineage**, **mandate binding**.

### PR #16 — OCI C01.5 — fenced constitutional epoch genesis and cumulative retirement

| Field | Value |
| --- | --- |
| Number | 16 |
| Title | OCI C01.5 — fenced constitutional epoch genesis and cumulative retirement |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-reconverged-epoch-genesis` |
| Head SHA | `91045f0599d0522e859fccd6823fb0ce26ddf5d1` |
| Base | `feat/oci-constitutional-reconvergence` |
| Files | 5 changed; +212 / −8 |
| URL | https://github.com/anungisa/nzila-os/pull/16 |

**Files touched, high level.** Closeout and publication scripts, signature tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** A new epoch is fenced. Genesis binds verified reconvergence, exact selected custody inventory, complete fresh recovery-identity rotation, and cumulative prior-authority retirement. Operational access and subsequent publication on the retired epoch are denied, including a local insertion fence. Reconstruction requires the original adjudication and charter evidence.

Primary groups: **succession**, **writer fencing**, **custody/restore**.

### PR #17 — OCI C01.5 — actual staged recovery exercise and dual-quorum review

| Field | Value |
| --- | --- |
| Number | 17 |
| Title | OCI C01.5 — actual staged recovery exercise and dual-quorum review |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-reconverged-recovery-exercise` |
| Head SHA | `536ee2928cd82896565420d1d9f98a662ea09ead` |
| Base | `feat/oci-reconverged-epoch-genesis` |
| Files | 4 changed; +164 / −7 |
| URL | https://github.com/anungisa/nzila-os/pull/17 |

**Files touched, high level.** Closeout script, signature tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Recovery reconstructs fenced genesis, verifies the pinned recovery catalog and ciphertext chains under exact recipient fingerprints, checks recovered bytes against an independently pinned workbook manifest, and requires identical bundle bytes across the declared pairs. Dual-quorum review re-performs the exercise. Recovered plaintext is not retained in the dossier. Local directories do not prove independent human custody. Byte recovery is not semantic restoration or disconnected operations.

Primary groups: **custody/restore**, **evidence integrity**, **truthful reporting**.

### PR #18 — OCI C01.5 — portable reconverged recovery evidence

| Field | Value |
| --- | --- |
| Number | 18 |
| Title | OCI C01.5 — portable reconverged recovery evidence |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-portable-reconverged-recovery` |
| Head SHA | `f88d7cd69341ba72964510726f2079d7d7187cb5` |
| Base | `feat/oci-reconverged-recovery-exercise` |
| Files | 4 changed; +198 / −8 |
| URL | https://github.com/anungisa/nzila-os/pull/18 |

**Files touched, high level.** Closeout script, signature tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Recovery evidence is portable: fixed evidence paths, complete package inventory, independently pinned trust-anchor set, original cryptographic reconstruction, archive decryption, and exact dual-quorum review. Replay must not require the live sender journal, generated success receipts, recovery home, or recovered plaintext archive. Independent pins cannot be substituted. Source loss is a designed replay case, not a reason to trust sender receipts.

Primary groups: **custody/restore**, **evidence integrity**.

### PR #19 — OCI C01.5 — recursive constitutional recovery portability and qualification capacity

| Field | Value |
| --- | --- |
| Number | 19 |
| Title | OCI C01.5 — recursive constitutional recovery portability and qualification capacity |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-recursive-recovery-portability` |
| Head SHA | `d99eaf7fa3bf87b448ff7923848f8a026429e66d` |
| Base | `feat/oci-portable-reconverged-recovery` |
| Files | 4 changed; +215 / −32 |
| URL | https://github.com/anungisa/nzila-os/pull/19 |

**Files touched, high level.** Closeout script, signature tests, closeout matrix, UE security-regression workflow including a longer custody-signature job budget.

**Invariant CIVIC/SAGE must later match.** Recursive recovery portability pins a canonical predecessor manifest, every root and successor signed boundary and transport, exact stage inventory, the union of referenced evidence, and terminal quarantine binding. Wrong independent chain pins are refused. Root recovery remains supported. Deeper predecessor coverage is a qualification obligation, not an implied pass. Timeout or missing evidence is a failure to qualify.

Primary groups: **custody/restore**, **succession**, **evidence integrity**.

### PR #20 — OCI C01.5 — PostgreSQL writer fencing candidate and concurrent qualification

| Field | Value |
| --- | --- |
| Number | 20 |
| Title | OCI C01.5 — PostgreSQL writer fencing candidate and concurrent qualification |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-distributed-writer-fence` |
| Head SHA | `0a3fc6c7cbe717f33f47c20e56b610b16a3e2b4d` |
| Base | `feat/oci-recursive-recovery-portability` |
| Files | 4 changed; +406 / −0 |
| URL | https://github.com/anungisa/nzila-os/pull/20 |

**Files touched, high level.** `scripts/oci/distributed-writer-fence.sql`, `scripts/oci/test_distributed_writer_fence.py`, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Authoritative writes are fenced. Each writer has an authenticated principal. Terms are monotonic. Controller handover and revocation are explicit. Prior-head compare-and-swap is atomic. Concurrent writer/controller races are serialized. Command history is retained. Exact receipt recovery is idempotent. This draft still assumes a single durable authoritative primary and does not claim distributed consensus.

Primary group: **writer fencing**. Sibling of #21, not its parent.

### PR #21 — OCI C01.6 — fixed-quorum writer fencing and durable reservation

| Field | Value |
| --- | --- |
| Number | 21 |
| Title | OCI C01.6 — fixed-quorum writer fencing and durable reservation |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-quorum-writer-fencing` |
| Head SHA | `04cade056cabbfcaabe55fe6d6a04c69ae51a423` |
| Base | `feat/oci-recursive-recovery-portability` |
| Files | 4 changed; +457 / −0 |
| URL | https://github.com/anungisa/nzila-os/pull/21 |

**Files touched, high level.** `scripts/oci/writer-fencing.py`, `scripts/oci/test_writer_fencing.py`, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Writer authority requires a fixed quorum under an independently pinned policy, writer possession, monotonic slot/term, durable per-voter reservation before signing, full certificate-chain replay, and atomic resource commit. Stale writers and duplicate operations are refused. Safety is conditional on non-rollback voter state and resource-side enforcement. A pinned config is not institutional authorization.

Primary group: **writer fencing**. Sibling of #20.

### PR #22 — OCI C01.6 — independently anchored voter reservations

| Field | Value |
| --- | --- |
| Number | 22 |
| Title | OCI C01.6 — independently anchored voter reservations |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-anchored-voter-reservations` |
| Head SHA | `e8a086afb3650e1f2177ecf62399e4f4d67a2f9e` |
| Base | `feat/oci-quorum-writer-fencing` |
| Files | 4 changed; +205 / −20 |
| URL | https://github.com/anungisa/nzila-os/pull/22 |

**Files touched, high level.** Writer-fencing script and tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Voter reservations are independently anchored. Reservation-authority identity is pinned. Per-voter/slot compare-and-swap is durable. Voting requires the exact signed reservation receipt. Certificate verification requires matching independent reservation receipts. Restored or cloned voter state must not be able to equivocate if the independent authority remains non-rollback and non-cloned. Legacy unanchored certificates stay synthetic.

Primary group: **writer fencing**.

### PR #23 — OCI C01.6 — threshold guardian reservations

| Field | Value |
| --- | --- |
| Number | 23 |
| Title | OCI C01.6 — threshold guardian reservations |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-threshold-guardian-reservations` |
| Head SHA | `d9dbdb78e081b293feab8108608c5e2fc3cd355e` |
| Base | `feat/oci-anchored-voter-reservations` |
| Files | 4 changed; +172 / −28 |
| URL | https://github.com/anungisa/nzila-os/pull/23 |

**Files touched, high level.** Writer-fencing script and tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Reservation authority is a threshold of distinct guardians, not a single guard. Guardian stores are separate and durable. Reservations bind exact proposal and voter. Quorum verification is mandatory at voter and certificate boundaries. Conflicting reservation quorums must not both succeed within the declared fault assumption. Conflicting reservations halt; they are not force-unlocked.

Primary group: **writer fencing**.

### PR #24 — OCI C01.6 — certified guardian membership transition

| Field | Value |
| --- | --- |
| Number | 24 |
| Title | OCI C01.6 — certified guardian membership transition |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-guardian-membership-transition` |
| Head SHA | `e7343d723c934c4f02544ebccfdb267e035fdce0` |
| Base | `feat/oci-threshold-guardian-reservations` |
| Files | 4 changed; +174 / −27 |
| URL | https://github.com/anungisa/nzila-os/pull/24 |

**Files touched, high level.** Writer-fencing script and tests, closeout matrix, UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Guardian membership change is a certified transition. The old configuration seals a terminal slot bound to the incoming config hash. New quorums acknowledge the exact certificate. Previous certified chain and operation-digest history are replayed. Retired guardians are excluded. The successor starts at the certified boundary. Reconfiguration does not reset duplicate detection. If the incoming quorum has not accepted, the safe result is halt.

Primary groups: **succession**, **writer fencing**.

### PR #25 — OCI C01.6 — recursive guardian membership and cumulative retirement

| Field | Value |
| --- | --- |
| Number | 25 |
| Title | OCI C01.6 — recursive guardian membership and cumulative retirement |
| State | OPEN |
| Draft | yes |
| Merged | no |
| Head branch | `feat/oci-recursive-guardian-membership` |
| Head SHA | `29a0ac5b8ae3ba0eb15f8c3d893f034590f94658` |
| Base | `feat/oci-guardian-membership-transition` |
| Files | 11 changed; +1513 / −61 |
| URL | https://github.com/anungisa/nzila-os/pull/25 |

**Files touched, high level.** Writer-fencing and custody scripts/tests; new `scripts/oci/anchor-witness.py`, `integrated-programme.py`, `test_portable_recovery_depth.py`; closeout matrix; new `docs/oci/integrated-final-closeout-programme.md`; UE security-regression workflow.

**Invariant CIVIC/SAGE must later match.** Guardian membership transitions may recurse only within a declared bound, with nested predecessor-proof authentication, cycle refusal, cumulative retirement, historical keygrip separation, and retained slot/term/operation history. Retired identities cannot be reintroduced. Retirement omission is refused. External freshness, rollback resistance, production resource fencing, institutional obligations, disconnected operating qualification, and independent adversarial acceptance remain distinct closeout gates. A generated receipt never replaces external authority. Qualification and institutional acceptance stay separate.

Primary groups: **succession**, **writer fencing**, **evidence integrity**, **truthful reporting**.

## Invariant groups CIVIC/SAGE must later match

These groups collect the design input above. They are matching obligations for later CIVIC/SAGE work. They are not a claim that the drafts already satisfy them in production.

### 1. Mandate binding

- A consequential institutional act binds a competent governing instrument, issuer, holder, powers, term, scope, and review trail.
- Authentication, tenant membership, workbook claim, purchase tier, steward role, platform staff, job title, or a generic office grant cannot substitute for mandate.
- Approval of a stable subject UUID is not approval of later corrected, disputed, or superseded bytes. Each proposed decision needs its own ceremony binding.
- Emergency succession is a precommitted, one-use, exact-state mandate. It is not an administrator override.
- Evidence release names recipient and purpose under current policy. Release is not consent, legal authority, or transmission.
- Protective recourse can suppress publication without waiting for a new collective adoption ceremony. Disclosure posture never returns permission by itself.
- Source pins: hashes and digests identify content; they are not signatures, legal applicability, or custody.

Draft sources: #6, #11, #12, #15.

### 2. Decision lineage

- Decision history is append-only, sequenced, predecessor-bound, and reconstructable.
- Draft, adopt, decline, dispute, supersede, withdraw, and correction remain distinct transitions.
- Computation, facilitator draft, reviewer note, and institutionally adopted finding are different objects.
- Reconstruction distinguishes missing, contradictory, revoked, inaccessible, and available sources. Missing narrative is not invented.
- A later event does not rewrite a historical decision. Withdrawal or supersession invalidates future publication of the prior head.
- Reconvergence selects custody/history/resolution explicitly and records invalidation of prior mandates, releases, exercises, and replicas.

Draft sources: #6, #15.

### 3. Custody / restore

- The institution holds an independently authenticated checkpoint. The expected commitment is not derived from the archive or restored tree under test.
- Restore refuses unsafe paths, duplicates, missing/extra payloads, changed bytes, and forged receipts. Destination creation is exclusive.
- Encrypted custody uses institution-controlled keys and exact recipient pins. Nzila does not take private keys.
- Custody lineage validates every history edge, refuses unresolved forks, and refuses compromised retained keys.
- Byte restoration is necessary and insufficient. Semantic reconstruction, governing-instrument inspection, and successor operation remain separate.
- Portable recovery replay uses independently pinned inventories and trust anchors, including after source loss.
- A restore receipt is byte-verification data, not proof of actor, timing, custody, consent, or operational continuity.

Draft sources: #6, #7, #8, #9, #12, #16, #17, #18, #19.

### 4. Succession

- Ordinary signing succession requires both outgoing and incoming policy thresholds on the same publication and refuses prior policy-hash reuse.
- Successor admission after conflict requires complete predecessor replay, inherited exclusions, and a fresh independent panel.
- Recursive succession is bounded, generation-bound, and cycle-refusing. Retired identities stay retired.
- Epoch genesis rotates recovery identities and fences the retired epoch against further operational publication.
- Guardian membership change is certified, sealed to a terminal slot, and started at that boundary. Cumulative retirement survives later transitions.
- Succession exercises treat the successor as a role dependency, never as a scored person. Byte-complete archives do not prove independent handover.
- Honest deferral and early exit remain valid. Embedding is not mandatory. Closure is not implied by an adopted minute alone.

Draft sources: #6, #10, #11, #13, #14, #15, #16, #19, #24, #25.

### 5. Writer fencing

- Only the current fenced writer/controller may commit authoritative state. Stale writers, duplicate operations, and prior-head races fail closed.
- Terms, slots, and handovers are monotonic. Revocation is explicit.
- Quorum writer authority requires durable reservation before signing, certificate-chain replay, and resource-side enforcement.
- Voter or guardian reservations are independently anchored or threshold-held so cloned/rolled-back local state cannot silently equivocate within the declared fault model.
- Membership transition preserves operation history and fencing term. Reconfiguration is not a reset.
- Conflicting reservations halt. Force-unlock is refused.
- A local candidate fence is not distributed consensus, production resource enforcement, or institutional authorization.

Draft sources: #9, #16, #20, #21, #22, #23, #24, #25.

### 6. Truthful reporting

- Reports distinguish self-assessment guidance, evidence-linked candidates, adopted findings, estimates, unknown coverage, and missing artifacts.
- Incomplete mapping cannot be reported as healthy, distributed, or verified.
- Exercise results are observed / not observed / not exercised / refused. They are not resilience scores, predictions, or OCRA numeric inputs.
- Synthetic, tabletop, fixture, and CI evidence cannot be reported as institutional, empirical, or independently verified exercise.
- Stabilization is not claimed from document production. Burden displacement is not reported as relief.
- Missing or disputed records are not passes. Deferred institutional choice is not a technical pass or failure.
- Confidence envelopes, if used, remain OCI confidence infrastructure. They are not a CLEAR score.
- CLEAR must not add a score, band, or ranking. OCI remains the one method.

Draft sources: #6, #17, #25. Canonical sources: `docs/oci/OCI_METHOD.md`, `docs/CIVIC_OCI_ALIGNMENT.md`, `docs/public-service/clear-method-canonical.md`.

### 7. Evidence integrity

- Validated traceability state is detached and immutable. Mutation after integrity computation fails closed.
- Evidence manifests bind exact document identity, version, and content hash. Digests are not truth and do not copy contents into a mandate.
- Publication and recovery require the actual surfaced or packaged set, not a convenient subset.
- Independent pins, complete inventories, and exact hashes outrank sender receipts and dashboard status.
- Quarantine, fork disposition, and exclusion lists are retained. Silent winner-picking is refused.
- Exact-head evidence applies only to that SHA. A previous passing head does not qualify a later head.
- Engineering fixtures never satisfy institutional evidence requirements.

Draft sources: #6, #8, #9, #12, #13, #14, #17, #18, #19, #25.

## Non-import and non-authority rules

1. **Not merged.** PRs #6–#25 remain open drafts as of this inspection.
2. **Not production authority.** Candidate docs on those heads say they are internal review candidates, not canon, not activation, and not institutional acceptance.
3. **Not SAGE runtime.** Do not import Union Eyes OCI/workbook/ICRA modules, UE authority adapters, UE qualification SQL, or `scripts/oci` candidate tools into SAGE as product runtime.
4. **Match invariants, do not fork UE.** Later SAGE-owned work may reuse neutral platform contracts and the canonical OCI method. UE-specific customer authority, case, and member semantics are not public-institution authority.
5. **Main remains method authority.** Until a later authorized merge, `docs/oci/OCI_METHOD.md`, `docs/CIVIC_OCI_ALIGNMENT.md`, `packages/oci-confidence`, and the CIVIC/OCI doctrine contract on `main` govern method identity.
6. **CLEAR adds no score.** CIVIC/SAGE Phase 0 and later matching work keep that rule.
7. **This register is design input.** It does not authorize CIVIC runtime, SAGE deployment, Union Eyes change, merge, or production use of the drafts.

## Review coverage

| Item | Count / result |
| --- | --- |
| PRs reviewed | 20 (`#6` through `#25`) |
| Open | 20 |
| Draft | 20 |
| Merged | 0 |
| Invariant groups | mandate binding; decision lineage; custody/restore; succession; writer fencing; truthful reporting; evidence integrity |
| Main method files recorded | `docs/oci/OCI_METHOD.md`; `docs/CIVIC_OCI_ALIGNMENT.md`; `packages/oci-confidence` |
| Output | this file |

No PR was checked out, merged, commented on, or modified. No Union Eyes file was edited. `C:\APPS\nzila-os` was not changed. Nothing was committed, pushed, or deployed.
