The bounded provider/native source lane is `node --import tsx tooling/scripts/qualify-nar-provider-recovery.mts --input /absolute/private/owner-plan.json --output /absolute/private/new-receipt.jsonl`. It validates and records the plan without executing by default. An actual run adds `--execute`; it requires separately granted owner authority. This source work has not executed that run.

The plan uses contract `ue.nar.provider-recovery-qualification.v1`, an exact clean 40-character candidate, an opaque authorization reference, an expiry within 24 hours, an owned account, a container beginning `ue-nar-qualification-`, a synthetic fixture organization UUID, explicit acceptance of retained immutable objects, retention years, and a total object budget of at most nine. Object scenarios are declared once each, with exact V2 envelopes for synthetic `nar.provider.qualification` / `qualification` records. Never put credentials in the plan or receipts.

The full gate fixes every scenario's `mode`, `expected` and `expectedReason`; positive cases explicitly use JSON `null`. It admits the native seven-year retention policy before provider construction or I/O, rather than rejecting a different policy after object creation. An owner cannot redefine a negative case as a successful read. Create-only retry fixtures exercise conditional creation and readback without overwriting or repairing existing objects. All four create-only attempts count toward the object budget, together with the two native objects. The explicitly narrower provider-only component lane retains its documented one-to-one-hundred-year range.

| Scenario | Mode | Expected | Expected reason |
| --- | --- | --- | --- |
| `create_locked` | `create_only` | `verified` | `null` |
| `existing_locked_retry` | `create_only` | `verified` | `null` |
| `existing_unlocked_refusal` | `create_only` | `conflict` | `PROVIDER_OBJECT_POLICY_UNLOCKED` |
| `same_path_wrong_content` | `create_only` | `conflict` | `NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED` |
| `short_retention` | `read_only` | `conflict` | `PROVIDER_OBJECT_RETENTION_TOO_SHORT` |
| `missing_hold` | `read_only` | `conflict` | `PROVIDER_OBJECT_LEGAL_HOLD_MISSING` |
| `provider_outage` | `read_only` | `unavailable` | `PROVIDER_OBJECT_READ_UNAVAILABLE` |
| `exact_historical_key_version` | `read_only` | `verified` | `null` |
| `disabled_historical_key` | `read_only` | `unavailable` | `NAR_EXACT_CREDENTIAL_UNAVAILABLE` |

Receipts retain each exact envelope SHA-256, mode, expected outcome/reason and observed outcome/reason. Full served admission checks those fields independently of `matched`. Policy observations contain no provider payloads or credentials. Exact credential failures deliberately redact the provider cause, so the disabled-key fixture remains owner-declared; an unavailable result does not establish why the provider withheld that version. V2 object verification uses the resolved exact version throughout the final seal check; explicit missing material cannot borrow an ambient current key.

The full plan also supplies `nativeSettlement`:

```json
{
  "contract": "ue.nar.native-settlement-qualification.v1",
  "canonicalDatabaseName": "ue_nar_qualification_canonical",
  "platformDatabaseName": "ue_nar_qualification_platform",
  "fixtureOrganizationId": "<same synthetic organization UUID>",
  "maxNewObjects": 2,
  "cases": [
    { "id": "ledger_failure_orphan", "decisionId": "<first immutable producer UUID>", "envelope": "<complete committed PlatformDecisionEnvelope object>", "lease": "<exact current original or admitted recovery lease object>" },
    { "id": "same_decision_concurrency", "decisionId": "<different immutable producer UUID>", "envelope": "<complete committed PlatformDecisionEnvelope object>", "lease": "<exact current original or admitted recovery lease object>" }
  ]
}
```

Use the existing native canonical fixture/constructor and governed recovery/signing source to prepare the declared synthetic immutable producers, adopted signing lifecycle, and live original or independently approved CR-25 recovery leases. The command neither fabricates those authorities nor seeds business decisions. The system connection must assume `union_eyes_system`, and all canonical reads must be admitted by its installed current source. The fixture names must begin `ue_nar_qualification_`. Both databases must be distinct loopback PostgreSQL 16 primaries. The platform fixture must be empty; the runner applies only the platform ledger/custody migrations there. It never installs those tables in the canonical database.

Execution requires `UE_NAR_PROVIDER_QUALIFICATION_ENABLED=true`, `UE_NAR_NATIVE_PROVIDER_QUALIFICATION_ENABLED=true`, `UE_NAR_V2_SIGNING_ENABLED=true`, `UE_NAR_PREPARED_SETTLEMENT_ENABLED=true`, production credential-resolution mode, locked seven-year retention and legal hold. These are qualification-process settings for owned fixtures. Current application deployment controls remain default off. Supply `DATABASE_URL` and `SYSTEM_DATABASE_URL` for the canonical fixture, `PLATFORM_DATABASE_URL` for the separate platform fixture, and `UE_NAR_QUALIFICATION_PLATFORM_OWNER_URL` for that same platform target. Credentials belong only in the execution environment. The owned account/container must exactly match the plan; connection strings and ambient provider aliases are refused.

The parent command runs the native child with the application TypeScript resolver, a finite 240-second deadline and a separate receipt at the output path plus `.native.jsonl`. The child rechecks the candidate, owner deadline, exact declared producer/lease and real current canonical admission at every signing/provider boundary. It injects an `08006` ledger fault for only the first declared decision, retains the verified stored orphan, removes the fault and retries the exact custody. It then runs two real adapters concurrently for the second decision and requires one identical receipt. Both scenarios independently re-read actual provider content/policy and both historical/current signing identities. Exactly two custody rows and ledger records must remain. Every receipt is create-exclusive, mode 0600, append-only and fsynced; no payloads, credentials or signed provider locators are emitted.

No scheduler, source enrollment, historical authority rewrite, object deletion or business mutation replay occurs. Partial execution retains its custody and receipts. A failed fixture cannot be reused as an empty fixture; preserve it for investigation. Rollback refuses any durable custody, including a failed or orphaned attempt. Actual execution and provider qualification remain pending until authorized and evidenced.

`--provider-only` explicitly selects a narrower object/credential lane. Its receipt cannot satisfy the full native provider/ledger recovery gate.
