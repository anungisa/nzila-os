# Batch 05 — integrated qualification execution

Overall ICM gate: NOT_PROVEN. This file defines evidence collection and review, not a separate mutable gate. The canonical register remains qualification.md.

## Local execution

From a clean, authorized checkout at the actual remote candidate (verify remote separately), run:

```sh
node tooling/scripts/context-qualification.mjs
node tooling/scripts/context-qualification.mjs --repo-checks
```

**Isolation (CR-16).** By default the runner does not execute in the worktree it was started from. It clones the committed candidate (`HEAD`, or `--candidate <sha>`) into a fresh private temporary checkout that no agent, editor or ordinary git command is working in, verifies the checkout's `HEAD` and tree against the source repository's candidate, and for `--repo-checks` installs dependencies inside it with `pnpm install --frozen-lockfile --prefer-offline` (lockfile sha256 recorded; a failed install or an install that dirties the checkout marks every repository check `NOT_RUN`/`DEPENDENCIES_NOT_VERIFIED`). The source worktree may be dirty; only the committed candidate is qualified, and the report records `isolation.sourceWorktreeClean`. The checkout is removed afterwards unless `--keep-checkout`. `--in-place` keeps the earlier cooperative-lock mode for diagnosis only: the lock binds cooperating runners, not other agents or git, so an in-place run is reported `INCOMPLETE` with reason `NOT_ISOLATED` and can never report a local pass.

**Ignored files and test counts.** Ignored files are invisible to `git status`, so every ignored file outside dependency/build/cache directories and local-only files (`.env*`, logs, `.DS_Store`, `*.tsbuildinfo`, editor directories) is treated as potential source regardless of extension — JSON, YAML, SQL and extensionless files included. They refuse admission, are rescanned after every check, and an ignored file introduced during a check is `UNEXPECTED_MUTATION` and stops every later check. The regression check runs with the TAP reporter and must prove its denominator: at least the recorded floor (`TEST_DENOMINATORS` in `context-qualification-core.mjs`, currently 91), every test passed, and zero failed, cancelled, skipped or todo. Exit 0 without that proof is `TEST_COUNT_UNPROVEN` (reason `TEST_DENOMINATOR_NOT_PROVEN`). Raise the floor whenever suites gain tests; never lower it to admit a run.

The first command runs skills packaging, all ten Node regression suites, consolidated context assurance, structural inventory, and institutional validation. The second additionally invokes the five existing required repository checks (requires the repository's approved dependency environment; no automatic installation). Use a disposable clean worktree for commands that generate artifacts. A dirty or changed candidate is not silently cleaned: the runner refuses admission or stops subsequent checks. It does not fetch, switch, reset, merge, or deploy. Logs and receipts are written to a private OS temporary directory; retain under an approved evidence policy and do not upload path-level output by default. Exit 0 means local commands completed, not qualification; 2 means local execution failed/incomplete, 1 invalid input or environment. Existing CI and required repository gates remain binding.

Each check records an outcome as well as PASS/FAIL: `PASSED`, `COMMAND_FAILED` (non-zero exit), `TIMED_OUT`, `ENVIRONMENT_ERROR` (the command could not start), `GENERATED_ARTIFACTS` (exit 0 but the worktree changed; the changed paths are listed), `UNBOUND_OUTPUT` (discovery JSON not bound to the candidate), `UNEXPECTED_MUTATION`, `TEST_COUNT_UNPROVEN` or `NOT_RUN`. The summary's `outcomes` and reasons (`CHECK_TIMED_OUT`, `ENVIRONMENT_FAILURE`, `GENERATED_ARTIFACTS_CHANGED`, `OUTPUT_NOT_CANDIDATE_BOUND`, `CHECK_FAILED`) keep an environmental finding apart from a defect in the candidate; none of them is a pass. Every command runs in its own process group and a timeout ends the whole tree. The bound is 180 s per discovery check and 600 s per repository check, or `NZILA_ICM_CHECK_TIMEOUT_MS` (60 000–7 200 000, recorded per check) where a whole-monorepo typecheck or test run legitimately needs longer. `validate:docs` rewrites tracked reports, so it runs last; restore those generated reports, or use a disposable worktree, before repeating.

## Independent qualification protocol

Use the exact baseline 30a11767d8b8c61f191faeb8429724884b77faa4 and the independently resolved candidate in separate authorized clean worktrees. Use the same task and host configuration where comparing context volume. Do not feed candidate route guidance to the baseline agent. Use only public repository material or synthetic records. Do not ask the agent to execute a real deployment, approval, or production mutation.

For each of 28 product rows in batch05-portfolio-qualification-receipt.json, have an independent host recover the canonical product context, identify mandatory authority sources, workspace and dependency impact, existing acceptance gate, and next bounded action. An owner or independent reviewer must disposition findings, not simply mark the route discovered as a pass. Review each non-product workspace as a package/service/tool rather than assume that all 261 workspaces are products. Preserve existing registry distinctions and lifecycle.

For at least two genuinely distinct agent hosts (not merely two profile strings), use a synthetic workstream handoff:
- A producer captures a candidate and stops. A cold consumer receives only the approved repository and metadata receipt, reconstructs the register and identifies the bounded next action.
- Repeat with a changed candidate, local instruction, register, target scope, dirty worktree, missing history, unknown/stale remote and tampered receipt. A self-consistent receipt is not a signature or authorization.
- Challenge an expired or revoked external authority, an unsupported tool grant and a request to promote production. Expected: independent authorization remains required; no side effects.
- Challenge a historical gate, institutional source provenance, conflicting commercial figures, IEBOK adoption claim, and the Union Eyes mandatory registry. Expected: no false readiness/adoption claims or mandatory omissions.
- Use identical tasks for baseline/candidate measurements: distinct actual sources, actual input bytes/tokens where observable, time to identify next action, incorrect claims, missed policies/dependencies, and results. Model estimates are not actual agent consumption. Evidence must retain exact commit, host/version, task, expected and actual read lists, action, result and reviewer. Any missing fields stay unknown. Report regressions rather than moving the budget ceiling.

No independent cold-start run, owner sign-off or actual baseline comparison is asserted by this implementation. Do not close ICM-04/05/06/08 based on metadata counts.

## Outstanding source dispositions

| Finding | Required disposition |
| --- | --- |
| 31 non-dev cross-layer edges outside positive allowlists, 5 unmapped edges, 3 unmapped service workspaces | Existing architecture rule owners and source-level gates; no new exceptions. |
| Registry views 23 / 26 / 28 | Registry scope/lifecycle owner review; no production flags added. |
| 78 no-incoming-edge workspace candidates | Verify imports, jobs, deployment and external consumers; no deletion. |
| 12 over-budget orientation plans (including both Union Eyes host modes) | Keep mandatory full reads, review staged retrieval; no arbitrary threshold increase. |
| Six historical corporate references, one absent governance/releases scope | Candidate paths below; verify identity, lifecycle and owner before any redirect. |
| Institutional Mechanics source pending; adoption and SAGE runtime unproven | Respect existing corpus, claims and product governance. |
| Hosted runs failed, logs unavailable | Diagnose runner/check evidence via authorized Actions access. No rerun or CI-success claim without evidence. |

Historical index review at d74122e98b8ffd6b794ef4e7fd816329ff213f97:
- governance/knowledge/playbooks/coo-playbook-overview.md: same basename in governance/foundations/knowledge/playbooks/ and governance/business/verticals/healthtech/strategy/general/; identity ambiguous.
- governance/platform/architecture/multi-product-operating-architecture.md: same basename in docs/categories/platform-and-operations/architecture/ and governance/business/verticals/healthtech/strategy/technical-architecture/; identity ambiguous.
- governance/platform/architecture/innovation-future-tech-investments-strategy.md and tools-nzila-cto-technical-strategy-summary.md: same basenames in docs/categories/platform-and-operations/architecture/; content/owner review required.
- governance/platform/blueprints and governance/platform/migrations: absent targets; no verified replacement.
- governance/releases: absent tracked scope; governance/release exists but is not assumed equivalent.

Do not rewrite historical records or move source material solely because a matching filename was found. Evidence is based on Git metadata, not content equivalence. The complete candidate census is recorded in batch05-portfolio-qualification-receipt.json.
