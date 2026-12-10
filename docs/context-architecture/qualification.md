# NZ-ICM qualification register

Baseline: 30a11767d8b8c61f191faeb8429724884b77faa4. Candidate: resolve branch head before every test. Overall gate: NOT_PROVEN. [Initial structural receipt](initial-structural-receipt.md) records partial evidence, not qualification. No product or deployment gate is changed.

| ID | Required proof | State |
| --- | --- | --- |
| ICM-01 | Tracked-path classification census, coverage and unresolved cases | OPEN — full candidate Git tree: 23,351 tracked, zero unknown at observed SHA; clean-checkout and hosted reproduction pending |
| ICM-02 | Canonical route validation, missing/escaping path rejection, agent host parity | OPEN — 26 routes, 108 plans and 224 product/host policy combinations evaluated; effective host behavior pending |
| ICM-03 | Complete workspace dependency graph and change-impact validation against existing architecture rules | OPEN — 261 manifests and root, 813 internal edges, 824 lock links; [layer and semantic review](structural-contract.md) and existing source-level gates pending |
| ICM-04 | Two independent agent hosts resume an interrupted workstream from files only | OPEN — [Batch 04 metadata protocol](batch04-agent-receipt.json); actual independent host takeovers, integrated Git reproduction and hosted proof pending |
| ICM-05 | Every catalog product and unregistered workspace dispositioned with owner and walk result | OPEN — [28/28 direct manifests observed](portfolio-baseline-receipt.json) and [28/28 declared registry/package matches](registry-reconciliation-receipt.json); owner disposition, independent walks and uncatalogued workspace census pending |
| ICM-06 | Knowledge, records and institutional context maps with provenance and privacy checks | OPEN — [Batch 03 metadata observation](batch03-institutional-receipt.json); semantic owner review, approved external-store discovery, full checkout and hosted verification pending |
| ICM-07 | Negative tests, drift detection, context budget and existing CI controls | OPEN — [scoped retrieval comparison](batch01-retrieval-receipt.json); independent host proof and hosted CI pending |
| ICM-08 | Adversarial independent walk: orient, act, verify, report; compare read volume and correctness to baseline | OPEN — [integrated execution protocol](batch05-qualification-execution.md); actual independent walks and baseline measurements pending |

Measure distinct files read, bytes/tokens where available, time to identify next action, incorrect authority/status claims, and missed mandatory dependencies. Use synthetic or public repository context only. For each run retain candidate SHA, agent/host, task, expected authoritative sources, actual reads, actions, results and evidence. A structural script PASS is not a semantic walk PASS. No merges or runtime changes are implied.

Reproduction: run the context validator at a clean candidate checkout; preserve output as governed evidence, run existing agent-skill validation and mandated repository checks. Independent reviewers must challenge stale status, conflicting instructions, broken/escaping links, cross-product impact and attempted privilege escalation.

## Candidate commands

```sh
node --test tooling/scripts/context-inventory.test.mjs tooling/scripts/context-plan.test.mjs tooling/scripts/context-drift.test.mjs tooling/scripts/context-contracts.test.mjs tooling/scripts/context-assurance.test.mjs tooling/scripts/context-retrieve.test.mjs tooling/scripts/context-cache.test.mjs tooling/scripts/context-structure.test.mjs tooling/scripts/context-knowledge.test.mjs tooling/scripts/context-handoff.test.mjs tooling/scripts/context-qualification.test.mjs
node tooling/scripts/context-knowledge.mjs HEAD
node tooling/scripts/context-structure.mjs HEAD > /tmp/nzila-context-structure.json
node tooling/scripts/context-retrieve.mjs product:union-eyes HEAD claude orientation
node tooling/scripts/context-assurance.mjs HEAD
node tooling/scripts/context-contracts.mjs --all HEAD
node tooling/scripts/context-contracts.mjs union-eyes HEAD claude
node tooling/scripts/context-plan.mjs institutional-engineering HEAD
node tooling/scripts/context-plan.mjs nzila-doctrine HEAD claude
node tooling/scripts/context-inventory.mjs HEAD > /tmp/nzila-context-inventory.json
node tooling/scripts/check-agent-skills.mjs
```

The inventory reads the committed tree (not dirty files) and workspace manifests selected by the audited pnpm-workspace patterns (unsupported syntax fails closed). Its classifications are heuristics, not retention or archival decisions; declared dependency edges are not runtime call graphs. Missing routes, unmatched catalog entries, unclassified files and unresolved workspace references are explicit discovery debt. Keep generated inventory private until path-level disclosure is reviewed. Do not treat this limited map as full monorepo or institutional qualification.

## Batch 05 consolidated evidence

[Full candidate metadata receipt](batch05-portfolio-qualification-receipt.json) binds the complete tree and 261 matching workspace blobs, all 28 product bindings, 108 plans, 224 product/host policy combinations and 36 institutional anchors. Modeled delivery including envelope is 3,680,738 bytes versus 8,553,274 full bytes (all plans), with 12 plans over budget. No actual agent consumption measured. Architecture and institutional review debt is retained. [Execution protocol](batch05-qualification-execution.md) and [local qualification-tool test receipt](batch05-local-tool-receipt.json) describe reproduction. Run `node tooling/scripts/context-qualification.mjs --repo-checks` in a clean approved checkout. All eight gate rows remain OPEN; no acceptance or release decision is implied.

## Local execution — VS Code host, 2026-12-06

Clean authorized worktree of the remote candidate (`feat/nz-icm-context-convergence`, verified against `origin`), Node v24.16.0, git 2.54.0, pnpm 10.33.0, dependencies from the frozen lockfile (offline, local store). Private receipts are held outside the repository under the operator's evidence store; nothing path-level is committed.

| Candidate | Run | Result |
| --- | --- | --- |
| `a922e1969` | `context-qualification.mjs` | localExecution PASS (skills, 10 regression suites, assurance, structure, knowledge); NOT_PROVEN |
| `a922e1969` | `--repo-checks` | lint PASS; typecheck and test:fast exceeded the 600 s bound (the bound signalled only the pnpm wrapper); validate:docs passed with 0 errors but rewrote tracked reports, so governance:audit never ran — runner defects, fixed below |
| `1c61ac643` | `--repo-checks`, `NZILA_ICM_CHECK_TIMEOUT_MS=3600000` | lint, typecheck PASS; test:fast COMMAND_FAILED: 41 664 passed, 16 failed, all in one native cohort (`db/__tests__/external-resource-read.postgres.test.ts`) that deliberately fails without an owned native PostgreSQL clone (missing prerequisite, not a candidate defect), and the run rewrites five tracked `artifacts/ue-v2-*.json` files (GENERATED_ARTIFACTS); governance:audit and validate:docs NOT_RUN behind the changed worktree |

Measurements refreshed at `a922e1969` (supersede the earlier counts): 23 357 tracked paths, 0 unclassified; 261 workspaces, 813 internal edges, 11 root edges, 0 unresolved references, 0 cycles, 78 isolated-workspace candidates, 5 unmapped architecture edges; 28 products, 4 engines, 26 routes, 108 plans; 12 orientation plans over the advisory budget; root-policy parity MATCH; 36 institutional anchors, 24 relationships, 1 empty scope, 6 corporate references for review, 5 unresolved.

Runner remediation: `86be182fa` (check outcomes, process-group timeouts, bounded configurable timeout, validate-docs last) and `1c61ac643` (end-to-end `qualify()` test; fixed a shadowing defect it exposed). 76/76 context regression tests.

Hosted validation: every Actions job on this branch since 2026-12-06 13:24Z failed in about 3 s with no steps; the check-run annotation reads "The job was not started because your account is locked due to a billing issue." This is an account-level dependency for the repository owner, not a workflow defect; no run was re-dispatched.

Gate effect: none closes. ICM-01 and ICM-07 gain a local full-checkout reproduction; hosted reproduction, independent host walks, owner dispositions and baseline measurements remain outstanding for every gate.

## Generated-artifact reconciliation (runner)

A repository check that changes the worktree is no longer simply stopped or restored. The runner records every changed path with its blob at the candidate and in the worktree. Changes confined to that check's declared generated outputs (`GENERATED_ARTIFACTS` in `context-qualification-core.mjs`, each with its generator: `test-fast` → `artifacts/ue-v2-*.json`; `governance-audit` → its six report/doc writers; `validate-docs` → `reports/doc-consistency.{json,md}`) are kept as private evidence, re-run once to test for a fixed point where the generator is cheap (`validate-docs`), and then restored so the independent checks after it run on the exact clean candidate. The check still reports `GENERATED_ARTIFACTS` and the run cannot pass: the candidate's committed outputs are stale and must be regenerated, committed and revalidated. Any other change — another check's outputs, untracked or deleted files, source edits — is `UNEXPECTED_MUTATION` and stops every later check. 84/84 context regression tests (new: cache, staged retrieval, reconciliation unit and end-to-end).

CR-16 (independent review II): qualification now runs by default in a disposable, independently owned checkout of the committed candidate, with HEAD/tree provenance verification and frozen-lockfile dependency installation inside it; the cooperative lock is retained only for the diagnostic `--in-place` mode, which reports `INCOMPLETE`/`NOT_ISOLATED`. Ignored-file detection is fail-closed (any type outside dependency/build/cache and local-only files) and rescanned after every check. The regression check must prove its TAP denominator (≥ 91 tests, all passed, none skipped/todo/cancelled) or report `TEST_COUNT_UNPROVEN`. 91/91 context regression tests. Gate rows remain OPEN; this is tooling integrity, not qualification.

`external-resource-read.postgres.test.ts` (the 16 test:fast failures at `1c61ac643`): this branch's Union Eyes heavy project still selects `db/__tests__/*.postgres.test.ts`. The Union Eyes integration line moved those cohorts to the native project and its mandatory native CI receipt in `fbd697f51`, which is not on `main` or this branch. The failure is a base-lineage condition resolved by the controlled ICM and Union Eyes convergence, not a prerequisite to inject into `test:fast`.
