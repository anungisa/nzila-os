# Union Eyes recovery verification

`pnpm db:restore-drill` checks source prerequisites. It does not restore a backup or measure service recovery. Its old `--execute` mode is refused because that path replayed migration SQL and incorrectly reported the duration as RTO.

An optional migration rehearsal creates a new local disposable database and removes only the database it created:

```sh
UE_DISPOSABLE_DATABASE=1 pnpm db:restore-drill --rehearse-migrations
```

This produces `MIGRATION_REHEARSAL` evidence. It does not verify backup usability, recover application data, measure RTO/RPO, or close recovery maturity. Existing migration history is not the canonical installation path.

For actual backup recovery, use the existing qualified snapshot restore interface (`tooling/scripts/restore-union-eyes-snapshot.mjs`) only on an authorized disposable target. Preserve the serving database. Reconcile the restored schema, current security contract, and exact expected data before admitting runtime access. `apps/union-eyes/scripts/dr/restore-verify.ts` compares a nonempty manifest with the exact declared schema table set; an incomplete manifest cannot attest full recovery.

OPS-04 remains open until an actual current backup archive is restored, application and canonical auth data reconcile, and recovery timestamps come from the executed operation. The current checksum/TEMPLATE native test and timestamp arithmetic do not provide that proof. OPS-06 reuses the existing preimage/forward-upgrade/transactional rollback engine with exact candidate and versioned-data evidence; container revision rollback alone is insufficient.

Keep restore artifacts and receipts private and bind them to their source candidate and archive content digest. The restore-process receipt binds the SHA-256 and size of the private archive copy actually used; signed locators are redacted. That receipt does not attest restored application usability or recovery time. Shared-snapshot manifest consistency and actual canonical application/auth data restoration remain unverified.

For an archive restore, pass the trusted artifact SHA-256 and byte size as `UE_DB_RESTORE_EXPECTED_SHA256` and `UE_DB_RESTORE_EXPECTED_BYTES`; mismatched bytes are refused before pre-clean. The owned local qualification mode (`UE_DB_RESTORE_PRESERVE_AUTHORITY=1`) additionally requires an empty owned target and verifies its exact native-clone owner, four restricted credentials and catalog memberships before preserving archive ownership/ACLs. Its private target proof is bound to the process-staged archive bytes. It cannot enable this mode against a remote database. The default managed flow still strips ownership/ACLs for subsequent source-owned reconciliation.

For a shared backup snapshot, keep the PostgreSQL exporting transaction open, pass its server-issued id to capture with `--snapshot-id`, and pass that same id to `pg_dump --snapshot`. Capture/verify run in repeatable-read read-only transactions with UTC rendering. A standalone capture without a shared exported id does not claim to be the backup's snapshot.

The owned qualification producer is `apps/union-eyes/scripts/dr/owned-restore-drill.ts`. Invoke it as a dedicated CLI child against the existing admitted, pinned PostgreSQL16 runtime, never inside a serving application process. It requires a clean candidate/current source plan, the existing private native runtime ownership file, `UE_NATIVE_TEMPLATE_URL`, actual PostgreSQL16 `psql`/`pg_restore`, and an operator-authorized Ed25519 key file readable only by its owner. The new output must have a canonical, existing parent owned by the operator and without group or world write access. Output and key paths must remain outside the source checkout; aliases and symlink parents or keys are refused. The key must also remain outside the new output directory. The command creates and disposes only its own unpredictable source/target clones and four restricted credentials per clone; it preserves the serving/template database.

```sh
UE_ENVIRONMENT=qualification TSX_TSCONFIG_PATH=apps/union-eyes/tsconfig.json \
node --import tsx apps/union-eyes/scripts/dr/owned-restore-drill.ts \
  --out "$RUNNER_TEMP/ue-owned-restore" \
  --operator-key-file "$RUNNER_TEMP/operator-key.pem" \
  --key-id "$RESTORE_OPERATOR_KEY_ID" --operator "$GITHUB_ACTOR"
```

It captures every non-system application table, including canonical `user_management` auth data, in the same exported snapshot used by the actual custom-format `pg_dump`. It runs the existing staged-byte/empty-owned-target restore guard, reconciles exact data/schema/security, recovers the original backed-up canonical auth bearer, and checks a real restricted application query. Independent nonempty foreign-tenant rows are observed through the operator before the restricted read must return zero. A revoked restored bearer must fail while a fresh real session still works. Both clone/login sets exist before catalogue comparison and are removed before final native admission and signing.

`executed-restore.signed.json` is produced only after successful cleanup and final source/native checks. Its measured RTO scope is **owned canonical auth and application query**, not served HTTP, a managed PITR exercise or production recovery. Its RPO uses observed source/restored write watermarks; no caller-supplied recovery timestamps are accepted. `operator-public.pem` contains only public verification material. Preserve signed evidence plus its bound admission/process metadata; keep `source.dump`, credentials and the operator private key private. Failures after preflight retain an unsigned, source/archive-bound `failure.json` and cannot update last success. Cooperative interruption refuses success and attempts owned cleanup; the enclosing isolated job must still run its owned-engine cleanup for a hard kill.

The existing operational restore probe reads `UE_RESTORE_DRILL_RECEIPT_FILE`, a separately trusted `UE_RESTORE_DRILL_PUBLIC_KEY_FILE`, `UE_RESTORE_DRILL_KEY_ID`, `UE_RESTORE_DRILL_OPERATOR`, and current `GITHUB_SHA`. Missing, invalid, future, 30 days old or older, wrong-candidate or wrong-operator evidence returns `unknown`. An owned-local receipt can pass only in an explicitly local/test/development/qualification environment; it cannot attest a staging/production managed restore. A CI-generated synthetic purpose key qualifies the isolated exercise only and is not an institutional/provider attestation. Full native execution, independent artifact readback and served recovery remain qualification requirements; contract tests and source presence alone do not close OPS-04.

## Cadence and records

[`operations-cadence.json`](operations-cadence.json) records the maximum interval, the named owner and each completed restore drill and incident exercise. `apps/union-eyes/lib/operations/operations-cadence.ts` validates it: an activity with no named owner, no completed record, an overdue record or a failed latest exercise is not satisfied, and an operator cannot accept their own exercise.

The owned drill commits a real sign-in on the source after the backup and requires the restored system to refuse it. The measured recovery point is therefore an actual loss window and is never zero by construction.
