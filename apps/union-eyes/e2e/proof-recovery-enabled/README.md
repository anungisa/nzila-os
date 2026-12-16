# Opted-in served CR25 admission journey

This separate configuration prepares four actual HTTP/browser scenarios: English and French proposal, two independent approval votes, admission, retained readback and replay; revocation after approval; foreign-tenant refusal. It uses the existing password/MFA/session helpers and kernel routes. It supplies no mocked response or provider, and starts no scheduler. A successful admission is expected to remain **pending with zero recovery attempts and no provider receipt**. It does not qualify served evidence settlement, real Azure, institutional adoption, accessibility or complete Step 2 acceptance.

Select exactly one profile per invocation: `desktop`, `tablet` or `mobile`. Missing, invalid or multiple selections are refused. The same four source scenarios produce **12 planned profile instances**, including two bilingual browser journeys and two HTTP negatives per profile. Each profile requires its own fresh qualified clone/server, four distinct preserved producer bindings and a new private manifest. These are browser viewport emulations; real-device evidence remains separate.

## Host prerequisites

Use a frozen current-source build on a **labelled, disposable loopback PG16 runtime**. Provision and admit the current constructor/forward schema, canonical session/auth transports, source commitments and CR25 storage before building. Native role, migration and catalogue qualification must already have actual passing receipts; discovery is insufficient. Install the matching Chromium browser on the host. The actual server must have `UE_DECISION_PROOF_RECOVERY_ENABLED=true` in its start environment; the test configuration never sets this flag. Leave production schedulers and provider jobs inactive. Do not point any transport at hosted, institutional or production data.

The shell must carry the owned runtime's existing private `DATABASE_URL`, `SYSTEM_DATABASE_URL`, `AUTH_DATABASE_URL`, `AUTH_SYSTEM_DATABASE_URL`, `UE_RUNTIME_OPERATOR_DATABASE_URL`, `UE_RUNTIME_STATE_DIR` and auth encryption settings. The operator is used only in a read-only database transaction. Actual served writes use real MFA sessions, ordinary runtime transport and the authority kernel.

Set these explicit acceptance inputs in the same owned shell:

```sh
export QA_TEST_ENV=true UE_ENVIRONMENT=local UE_CANONICAL_BOOTSTRAP_V2=1
export PLAYWRIGHT_TEST_AUTH=false
export UE_DECISION_PROOF_RECOVERY_ENABLED=true
export UE_PROOF_RECOVERY_SERVED_ACCEPTANCE=owned-enabled-v1
export UE_PROOF_RECOVERY_VIEWPORT_PROFILE=desktop
export PLAYWRIGHT_BASE_URL=http://127.0.0.1:3002
export UE_RUNTIME_POSTGRES_CONTAINER_ID=<full-owned-container-id>
export UE_RUNTIME_OWNER_TOKEN_FILE=<absolute-private-runtime-owner.txt>
export UE_PROOF_RECOVERY_SERVED_FIXTURE=<absolute-new-private-manifest.json>
export UE_PROOF_RECOVERY_EXPECTED_ARTIFACT_ID=<frozen-qualified-build-artifact-id>
```

`/api/version` must identify the current full Git SHA and the frozen qualified build's artifact ID. Preserve that ID from the host's artifact qualification receipt; do not derive a desired artifact ID from a live server response. The local `.next/BUILD_ID`, current source-plan hash, source commitments, database fingerprint, exact Docker mission/owner labels and loopback port must agree. Set the existing build's `GITHUB_SHA` and `ARTIFACT_ID` bindings when starting the owned server. An enabled flag in the test process cannot substitute for the actual server returning `recoveryEnabled=true`.

## Preserved producer prerequisite

Supply **four distinct genuine retained producer obligations**, keyed `en`, `fr`, `revoked`, `foreign`, in the existing primary synthetic organization. Each must already be quarantined with `PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED`, retain its exact original authorized envelope and original claim/audit evidence, and have no recovery generation. Preserve the original native/producer qualification receipt in a private file. The fixture verifies its hash, original DB binding and corresponding claim audit. This receipt is a qualification prerequisite, not authority manufactured by the test.

Canonical intake and escalation deliberately create canonical proofs instead of legacy platform obligations. Therefore running a canonical intake, copying metadata, signing a replacement or operator-inserting an invented historical envelope is **not** a valid way to satisfy this prerequisite. Materialize preserved, previously authorized producer evidence through the owned host's reviewed lineage/fixture process before this journey. If that evidence cannot be recovered, positive served acceptance remains unexecuted; preserve the default-off negative receipt separately.

Create a private input JSON with the four keys above. Each value has exactly `decisionId`, `producerAuditId` and `producerEvidencePath` (absolute private receipt path). Then, from `apps/union-eyes`:

```sh
pnpm exec tsx e2e/proof-recovery-enabled/prepare-manifest.ts \
  /absolute/private-producer-input.json "$UE_PROOF_RECOVERY_SERVED_FIXTURE"
pnpm exec playwright test --config playwright.proof-recovery-enabled.config.ts --list
pnpm exec playwright test --config playwright.proof-recovery-enabled.config.ts
```

The manifest creator is read-only and uses exclusive-create output. It records source/build/ownership bindings and existing producer digests; it grants nothing. Protect both private JSON files with mode0600. The browser journey refuses missing, stale or substituted bindings. Its hooks create only new, explicitly synthetic recovery rules/policy/mandates through actual governance routes. Rules and mandates must start in a fresh owned namespace; existing adopted authority is never replaced.

The manifest binds the selected viewport profile. Immediately before the first governance write, the harness exclusively creates a mode0600 consumption marker in the existing private runtime state directory, keyed by immutable container ID and database fingerprint. That marker has no overwrite/removal path and is retained after both failure and success. A second profile or retry must use a fresh qualified clone and fresh bindings. Never reset, delete, reopen or rewrite a namespace, genuine producer, approval, recovery generation or history to make another profile pass. Preserve failed-run evidence until the owner/disposable harness authorizes separate closure.

After the journey, its own mandates are revoked and rules retired through HTTP. The synthetic adopted policy, original claims, original terminal rows, votes, admitted pending generations and audit/history remain as disposable qualification evidence. No evidence is deleted or overwritten. Destroying the runtime is a separate owned-estate action, outside this test.

## Three isolated execution recipes — all NOT_RUN

The machine-readable [execution-recipes.json](execution-recipes.json) contains the same three invocation recipes. Each `qualified-host.env` must already bind a different fresh, qualified owned clone/server and its private state. It must carry the host prerequisites above, the exact frozen artifact ID and real restricted transports. Each private profile folder must already be mode0700 and contain that profile's four preserved producer inputs. These commands do not create/import producers or authorize clone disposal.

Desktop uses the existing experience target1440×1000 with Desktop Chrome:

```sh
. /absolute/private/fresh-desktop/qualified-host.env
export UE_PROOF_RECOVERY_VIEWPORT_PROFILE=desktop
export UE_PROOF_RECOVERY_SERVED_FIXTURE=/absolute/private/fresh-desktop/served-manifest.json
export UE_PROOF_RECOVERY_SERVED_REPORT=/absolute/private/fresh-desktop/playwright.json
export UE_PROOF_RECOVERY_SERVED_ARTIFACTS=/absolute/private/fresh-desktop/browser-artifacts
pnpm exec tsx e2e/proof-recovery-enabled/prepare-manifest.ts /absolute/private/fresh-desktop/preserved-producers.json "$UE_PROOF_RECOVERY_SERVED_FIXTURE"
pnpm exec playwright test --config playwright.proof-recovery-enabled.config.ts --project enabled-desktop
```

Tablet uses the existing iPad(gen7) Chromium target on a different fresh clone:

```sh
. /absolute/private/fresh-tablet/qualified-host.env
export UE_PROOF_RECOVERY_VIEWPORT_PROFILE=tablet
export UE_PROOF_RECOVERY_SERVED_FIXTURE=/absolute/private/fresh-tablet/served-manifest.json
export UE_PROOF_RECOVERY_SERVED_REPORT=/absolute/private/fresh-tablet/playwright.json
export UE_PROOF_RECOVERY_SERVED_ARTIFACTS=/absolute/private/fresh-tablet/browser-artifacts
pnpm exec tsx e2e/proof-recovery-enabled/prepare-manifest.ts /absolute/private/fresh-tablet/preserved-producers.json "$UE_PROOF_RECOVERY_SERVED_FIXTURE"
pnpm exec playwright test --config playwright.proof-recovery-enabled.config.ts --project enabled-tablet
```

Mobile uses the existing Pixel7 Chromium target on a third fresh clone:

```sh
. /absolute/private/fresh-mobile/qualified-host.env
export UE_PROOF_RECOVERY_VIEWPORT_PROFILE=mobile
export UE_PROOF_RECOVERY_SERVED_FIXTURE=/absolute/private/fresh-mobile/served-manifest.json
export UE_PROOF_RECOVERY_SERVED_REPORT=/absolute/private/fresh-mobile/playwright.json
export UE_PROOF_RECOVERY_SERVED_ARTIFACTS=/absolute/private/fresh-mobile/browser-artifacts
pnpm exec tsx e2e/proof-recovery-enabled/prepare-manifest.ts /absolute/private/fresh-mobile/preserved-producers.json "$UE_PROOF_RECOVERY_SERVED_FIXTURE"
pnpm exec playwright test --config playwright.proof-recovery-enabled.config.ts --project enabled-mobile
```

Do not put these three projects into one invocation or source one clone's environment for all three. The configuration exposes only the explicitly selected project. No command above resets an existing namespace.

## Evidence boundary

`playwright --list` proves parsing/discovery only. The pure fixture-contract tests prove refusal of malformed/remote/unowned/stale/substituted inputs without browser or native execution. Neither is a served pass. Preserve the actual Playwright JSON, traces, screenshots and attached admission-scope receipts privately when the host prerequisites are satisfied. Keep these four scenarios outside both the default browser smoke and default-off runtime configurations.

The prepared EN/FR checks assert matching lifecycle behavior and accessible translated controls, page language, keyboard focus/submission, no horizontal overflow and no serious/critical violations from the existing axe helper. Full axe findings and incomplete checks are retained in each actual UX attachment. Automated checking covers only a subset of barriers; screen-reader, visual, real-device and conformance review remain unqualified. No UX assertion has run merely because all three profiles discover successfully.
