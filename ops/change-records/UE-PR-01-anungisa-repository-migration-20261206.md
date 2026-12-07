# UE-PR-01 GitHub account migration

The owner directed all further repository work through `anungisa` on December 6, 2026. The public fork `anungisa/nzila-os` was created from `anungis437/nzila-os` at main `30a11767d8b8c61f191faeb8429724884b77faa4`. Its separate local clone preserves the active VS Code integration and ICM worktrees. The old repository remains a read-only upstream reference. At 01:22:46 UTC on December 7, the owner-directed account move also redirected the shared VS Code/ICM `origin` to `anungisa/nzila-os`, retaining a read-only `legacy-anungis437` remote. Their branch heads (`57a71bd9b1bba701982df92668418fbf75a86406` and `48894f09ffbb76e76c0e4a864dbd3dc9072651bb`) were verified unchanged; no checkout, reset, clean, stash, merge, rebase, global Git configuration or uncommitted-file operation was performed.

## Controls retained

The original active default-branch ruleset was copied with all 16 required GitHub status checks, strict freshness, pull-request requirements, deletion and force-push protection, and no bypass actors. All eight environments, their deployment branch restrictions, and 51 non-secret variables were copied. Production still forbids administrator bypass. The staging founder approval reviewer was migrated from the owner's old account to `anungisa`, with the approval requirement and self-review setting retained. Both accounts belong to one founder; this is an owner checkpoint, not independent review. Cloud readback receipts establish the actual settings.

## Source scope

Active repository checks, staging workflow owner guards and operator defaults now require `anungisa/nzila-os`. They retain main-only dispatch, source ancestry, the exact admitted staging candidate, fixed subscription, protected environment, digest provenance and remote-runner requirements. The production changelog link uses the actual workflow repository. No application behavior, runtime authorization, identity bypass, tenant fixture or serving image changed. The generated catalog source binding is refreshed separately without changing authority entries.

Historical PR links, signed founder authorization records and the original repository provenance of already built images remain unchanged. Existing image labels must continue to be validated against their real source. A new repository does not convert a prior receipt into a new passing result.

## Release hold

This branch is prepared for qualification. It is not merged or deployed. Existing repository gates must pass before review/promotion. The failed original-account staging acceptance run 47724859398 never started tests because GitHub reported an account billing lock; it is not acceptance evidence.

A fork does not inherit encrypted Actions secret values or Azure workload identity federation. Restore only verified existing references through protected storage; do not invent credentials, reuse legacy staging personas against production, loosen Key Vault networking/RBAC, forge sessions or modify release gates. The existing V2 staging plan/deploy identities now also trust the exact new repository/environment subjects, with issuer and audience unchanged; no Azure roles were assigned or broadened. Their six verified client/tenant/subscription identifiers were installed in the corresponding protected GitHub environments. Encrypted persona/admin credential values and other workload bindings remain pending; GitHub cannot return stored secret values through its API. New-account release workflows remain held until those dependencies and exact-head checks are verified. No production revision or live customer data was changed by this migration.


## Observed check blockers and scoped corrections

New-account CI actually ran on initial head `35b89cbcb097affca6580a0a7c823ca8599242e9`. It found an expired operations snapshot and dependency vulnerabilities, while its required Lint & Typecheck context passed. The prepared correction updates only the affected transitive dependency constraints/lockfile. The audit changed from 2 critical, 33 high, 6 moderate and 2 low findings to 0 critical/high/low and 1 moderate legacy `glob@7.2.3` finding. The unchanged canonical supply-chain policy passes the new report, with zero waivers. This does not mean all severities are clear or that production has been upgraded.

The operations generator now records input qualification, rejects old/future/undated and foreign/unbound observations, and preserves measured zero only when its source is current and bound. Its fresh new-account snapshot has no completed main-branch build history and leaves those metrics unavailable; the August DORA/cost exports remain historical. Four source-qualification tests pass. Operations-pack validation passes without changing its freshness limit; its workflow additionally runs those tests and the six public reliability-checker contract tests.

The scoped incident source is now included in this same draft. Its monitoring/edge/registry templates, strict public postflight, runbook and proposed application probes preserve existing release authority. The live public restoration is already verified; prepared source and native probes remain unreleased. Current complete source checks and all required CI contexts must pass before review or merge.


## Additional exact-source scanner and manifest corrections

The broader Trivy scan found a separate critical cross-spawn dependency in `.kilo/package-lock.json`; Kilo keeps its existing plugin/toml/zod versions and now overrides cross-spawn to 7.1.1. Its existing high-severity audit passes; two moderate findings remain visible. No scanner exclusion or threshold changed, and no active VS Code or ICM tooling file was overwritten.

The updated root lockfile correctly tripped the existing native source commitment gate. Regenerated the prospective source plan through the unchanged pinned, network-isolated Python/wheelhouse collector and `plan.ts --self-test`. Both generator runs matched. All 783 tables and 6,326 statements retain the same schema/authority semantics; only the root lockfile commitment and derived source digests changed. The unchanged catalog generator then refreshed its source-plan digest; all authority entries, functions, grants and policies compare equal. No reviewed historical baseline, gate implementation, capability status or production database was altered. Exact-source CI and full runtime acceptance remain required.
