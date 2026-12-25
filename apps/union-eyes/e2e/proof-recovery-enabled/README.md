# Opted-in served CR25 admission journey

This separate configuration prepares four actual HTTP/browser scenarios: English and French proposal, two independent approval votes, admission, retained readback and replay; revocation after approval; foreign-tenant refusal. It uses the existing password/MFA/session helpers and kernel routes. It supplies no mocked response or provider, and starts no scheduler. In default admission-only mode, a successful admission remains **pending with zero recovery attempts and no provider receipt**. An explicit optional qualified-provider mode is described below. Preparing this source does not qualify served settlement, real Azure, institutional adoption, accessibility or complete Step 2 acceptance.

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

### Actual original producer programme — source prepared, NOT_EXECUTED

`materialize-producers.mts` supplies an internally executable source path on an already admitted, fresh owned native PG16 runtime. It uses the existing canonical session factory, actual filing-capacity check, decision evaluator, claim write, mandatory audit and original registrar in one transaction. A separate read-only operator verifies the committed envelope, claim and audit binding; the tenant receives no raw registry-envelope read grant. This is an actual native source invocation, not a claimed HTTP submission or historical authorization invented from metadata.

The programme durably records twelve distinct producer intents before their mutations: four slots for each of the three profiles. It then invokes the actual original registry worker with its default inspect/settle implementation against a separately owned strict-TLS loopback503 Azure SDK endpoint. Its storage credential is explicitly synthetic. No provider response, worker port or database clock is mocked; no worker status, retry timestamp, history or generation is manually advanced. All twelve original attempts and their unchanged backoffs must actually execute. The SDK's four HTTP tries remain unchanged too. The original scheduling floor exceeds five hours; the worker has a325minute safety deadline that retains incomplete progress and fails rather than relaxing a gate.

Use a clean exact committed source and the existing source-qualified restricted transports, private owner token, full Docker container ID, separate `ue_platform_sandbox` ledger and local fixture signing material. The long qualification host must use a **fresh** `RETAINED_PRODUCER_QUALIFICATION` local vault fixture (closed390minute certificate profile); never replace an existing served vault or rewrap its data implicitly. From `apps/union-eyes`, after the native constructor/role/migration receipts pass:

```sh
node --import tsx e2e/proof-recovery-enabled/materialize-producers.mts \
  --candidate "$(git rev-parse HEAD)" \
  --out "$UE_RUNTIME_STATE_DIR/retained-original-producers" --execute
```

Re-entry in the same private output namespace checks the saved candidate, original database/container, source hashes and exact producer identities. It reuses genuine committed producers and continues the real pending worker schedule; it never resets a terminal obligation. The private outputs include original producer receipts, an fsynced actual worker journal, actual loopback503 observations and `desktop.producer-input.json`, `tablet.producer-input.json`, `mobile.producer-input.json`. These inputs become usable only after every original row is quarantined with the required failure, twelve claimed/outcome events and generation zero. A partial file, source presence, SDK-only probe or prepared command is not a lineage qualification receipt.

The source-owned `tooling/scripts/run-ue-retained-proof-qualification.mjs` orchestrates the retained producer programme, actual build qualification and three new owned physical restores on one Linux qualification runner. It uses actual `pg_basebackup -Ft -Xs` and `pg_verifybackup`; it does not describe those operations as a logical dump. Before browser admission, the source and each restored host must have the exact same PostgreSQL system identifier, observed catalogue digest and full original-producer lineage digest. Each restored host has a different container identity and loopback database fingerprint. `UE_PROOF_RECOVERY_CLONE_CUSTODY_FILE` binds its private restore receipt by hash in the served manifest, and actual target observations are repeated before governance writes. Original producer receipts keep their original database/container binding and are never rewritten to impersonate the clone.

The admission code parses each original producer receipt, pins its exact candidate and producer sources, and compares its immutable envelope and original claim/audit hashes with the actual current database. It additionally requires the complete original25-event sequence: initial pending row, twelve distinct claimed leases with exact ordinal and outcome, and eleven actual default backoff intervals before the final required quarantine. A hash of an arbitrary note, a count-only twelve-event assertion, a single terminal snapshot or a stale producer receipt cannot satisfy this admission. Private state/output/receipt aliases and symlinks are refused before mutations. All prepared orchestration and source checks remain distinct from actually executing this programme.

Keep the long programme and any measured dump/restore/profile runs in the same owned job while its original vault/signing/encryption material remains live. Preserve actual restore provenance and fresh namespaces for each profile. **Never upload raw private keys, runtime credentials, `.env` files or auth archives to carry a database between jobs.** Producer receipts and public CA/transport evidence contain no such credentials. This original-outage programme establishes neither Azure WORM custody nor provider recovery settlement; the optional provider bridge below retains all its separate owner/evidence gates.

Create a private input JSON with the four keys above. Each value has exactly `decisionId`, `producerAuditId` and `producerEvidencePath` (absolute private receipt path). Then, from `apps/union-eyes`:

```sh
pnpm exec tsx e2e/proof-recovery-enabled/prepare-manifest.ts \
  /absolute/private-producer-input.json "$UE_PROOF_RECOVERY_SERVED_FIXTURE"
pnpm exec playwright test --config playwright.proof-recovery-enabled.config.ts --list
pnpm exec playwright test --config playwright.proof-recovery-enabled.config.ts
```

The browser harness repeats the host admission in a child Node process, `check-owned-host.mts`, before its first test: it compares every source commitment with the working tree and the observed database host with the restore custody. It is a separate process because the browser runner compiles specifications as CommonJS and cannot load the constructor sources, which use `import.meta`.

The acting person is the organization administrator, because the operational controls page admits only operational administrators; that office opens the page and nothing else. Every recovery step still rests on the accepted, obligation-scoped `recover_proof` mandate.

If a profile stops, the runner writes a public-safe `<profile>.stopped.json` naming the stage, the source line and the scenario titles that failed, and never the messages.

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

## Optional actual provider settlement bridge — source prepared, NOT_EXECUTED

The same four definitions (12 planned profile instances) also support the explicit `qualified-provider-v1` mode. The EN/FR cases perform the existing genuine proposal, two independent current votes and admission, then invoke `run-settlement.mts` for exactly that organization, original decision, admitted attempt and generation. The worker uses the real restricted system transport and provider, with its normal current authority, immutable envelope and exact lease checks. A second independent provider/ledger read verifies settlement; the served detail and translated screen must then show the settled generation. A second exact invocation must attempt zero work and retain the same receipt. Original claim and producer hashes must remain unchanged. Neither HTTP nor authority/provider responses are mocked.

This mode needs all preceding prerequisites plus actual passing, hash-pinned full nine-scenario provider and two-case native orphan/concurrency qualification receipts from the existing [provider qualification command](../../../../tooling/scripts/nar-provider-recovery-qualification.md). Component subsets cannot qualify the composite gate. Existing immutable provider objects are retained; the owner explicitly accepts a maximum of two additional non-disposable objects for the EN/FR decisions. Never reuse qualification decision IDs as fabricated historical business producers.

Before manifest preparation, supply a private mode0600 owner plan and set:

```sh
export UE_PROOF_RECOVERY_SERVED_SETTLEMENT=qualified-provider-v1
export UE_PROOF_RECOVERY_SETTLEMENT_OWNER_PLAN=/absolute/private/fresh-profile/settlement-owner.json
```

The strict owner schema is exported by `settlement-contract.ts`: schema `ue.proof-recovery-served-settlement-owner.v1`; exact candidate, frozen artifact, selected viewport, source-plan SHA256, owned database fingerprint/container ID, primary synthetic organization, opaque authorization reference and expiry within 24 hours; exact Azure account and qualification-only container; separate same-owned-loopback `platformDatabaseName` and `platformPrincipal` beginning `ue_nar_qualification_`; `acceptsNonDisposableImmutableObjects:true`, `maxNewObjects:2`; the exact two EN/FR original decision/claim/envelope digests; and absolute private paths plus SHA256 digests for the qualification plan, provider JSONL and native JSONL receipts. Those prerequisites do not confer current signing or recovery authority.

The already qualified host must separately install the existing platform ledger/custody schema in that dedicated served platform database with an unprivileged, NOINHERIT, membership-free login. No DDL, role provisioning or fixture/producer creation occurs in this bridge. `PLATFORM_DATABASE_URL` must use that declared login/database on the same loopback port/container as canonical; all four canonical application transports remain restricted. The platform ledger/custody must contain only the two declared decisions or be empty. The separate platform and canonical connections are never represented as one transaction.

Both server and worker host must explicitly enable the existing default-off V2/prepared/recovery controls. The worker additionally requires the existing provider qualification control, production-mode application code on the owned local QA host, actual reviewed Key Vault configuration, exact `AZURE_STORAGE_ACCOUNT_NAME` / `NAR_AUDIT_CONTAINER_NAME`, locked immutability and legal hold, and no ambient Azure connection string. The served metadata must actually report prepared custody enabled. This configuration starts no scheduler and never activates production. Each invocation is bounded to one attempt and at most 240 seconds; a lost acknowledgement preserves the ordinary durable prepared intent and recovery lease rather than resetting it. The browser retains both exclusive-created, fsynced private JSONL verification receipts and their hashes. Browser time limits cover the two bounded invocations.

The default admission-only recipe is unchanged. To use the optional mode, add the two owner bindings above to exactly one fresh profile's existing environment **before** creating its manifest; then use the same prepare and Playwright commands. All owner/evidence hashes and scope bindings are rechecked at execution boundaries. No actual browser/provider/native positive settlement has been run by preparing or discovering this source. Actual execution and its immutable objects require the separately supplied qualified owned-host inputs.
