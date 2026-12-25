# Context retrieval contract

Discovery only. Source content is read at the exact commit; no code execution or authority inference. The existing context planner, product binding and drift checks remain canonical.

## Profiles

- Orientation: selected complete catalog row and related engine rows, exact literal registry record with source lines, full mandatory policy and all other referenced documents. Explicit CIVIC orientation may scope the catalog. Broad routes remain full.
- Full: complete canonical sources, mandatory reads and policy. Identical root policy content may be read once while retaining both paths and their blob identities.

The delivery list is ordered. FULL means the operator must read the entire pinned source independently; its contents are not embedded in the compact JSON. SCOPED contains a selected-record projection. IDENTICAL_ALIAS references byte-identical AGENTS.md content and retains the CLAUDE.md identity. None of these markers changes host-level policy obligations.

Registry extraction accepts only the audited literal declaration grammar and known preamble/export boundary; unsupported syntax, missing identity, mismatch or nonliteral values require full read. The extractor does not import, execute or evaluate the registry. Catalog projection uses JSON semantics and retains the complete product row and consuming engines; global scoring and financial models are excluded and require full-source review. No projection is used when larger than the original.

Use full context for any change to the canonical sources, cross-product comparison, applicable implementation decision, security/authority evaluation or acceptance. Independently retrieve policies for actual edit targets. Retain the whole blob hash for drift; any source change still requires review. Projection contents can include internal commercial information; do not log, publish or persist them outside authorized repository context.

## Accounting and acceptance

The existing 64 KiB / 12-file advisory limits are unchanged. Compare full planned content bytes with scoped loaded-source bytes. The separate estimated input metric adds the entire compact JSON envelope to the full-source bytes (including a newline); it is a conservative planning estimate, not observed tokens or agent reads. The assurance report emits counts and sizes, not projections. Over-budget plans require explicit review; they are not waived by this batch.

Run `node tooling/scripts/context-assurance.mjs HEAD` for the consolidated structural comparison. Reproduce the seven retrieval tests together with the existing regression suite. Independent actual host consumption, semantic correctness, CI and governance verification remain open.

## Staged retrieval, mandatory reads and budget exceptions

`node tooling/scripts/context-retrieve.mjs <route|product:id> [ref] [host] [mode] [CAPABILITY-ID,...]`. `mode` is a profile (`orientation`, `full`) or a task phase: `requirement`, `capability`, `dependency` (orientation profile) or `implementation`, `security`, `acceptance` (always the full profile; requesting projection for these phases is refused, never downgraded).

Every delivery is ordered in stages: `01-orientation` (root and router policy), `02-mandatory-policy` (scoped policy and mandated route reading), `03-requirement-navigation` (portfolio catalog), `04-capability-discovery` (platform registry, Union Eyes capability registry), `05-dependency-authority` (workspace manifests), `06-implementation` (product sources), `07-security-acceptance` (states whether the delivery satisfies a security, authority or acceptance decision — only the full profile does). Nothing is omitted by staging; it only orders delivery.

The Union Eyes capability registry stays whole and canonical. Under orientation it may be delivered as a navigation index (identity, title, state and exact line range of every record, plus the complete declaration header that defines the states); with selected capability ids, as their complete records plus the header. Extraction uses the restricted literal grammar (string concatenation of literals is the only operator accepted); unsupported syntax, an unknown id or a projection no smaller than the source means a full read. Before any change to Union Eyes the full registry is mandatory, which the `implementation` phase enforces.

The 64 KiB / 12-file target is advisory. Over it, `budgetExceptions` names every whole source keeping the delivery over: path, blob, bytes, stage, the task phase, why it cannot be omitted, whether staged delivery is possible (anything after the root policy), whether a later refactoring is justified (a single source over half the target), and `skipPermitted: false`. An exception records the cost; it never permits skipping a source.

## Candidate-bound reuse

The repository inventory behind product retrieval (the 23k-path census and 261 workspace manifests, about 4 s) is a pure function of the commit and of its tool sources. It is cached in a private directory outside the repository (`$NZILA_ICM_CACHE_DIR`, else `$XDG_CACHE_HOME/nzila-icm` or `~/.cache/nzila-icm`; directories 0700, files 0600), keyed by the exact commit, a namespace and the SHA-256 of the deriving tool sources, and re-verified against its own digest on every read; any mismatch is a miss. Projected source contents are never cached. `NZILA_ICM_CACHE=off` disables it. Source sizes are read with one batched `git cat-file --batch-check` instead of one process per path.

Measured on `product:union-eyes` (claude, orientation) at the ICM candidate, local VS Code host: cold 4.7 s, warm 0.53 s end to end (`inspectProducts` 4.7 s → 0.16 s); loaded source bytes 238 333 → 115 759 (capability registry index in place of its 148 502-byte whole); compact envelope 39 410 bytes; inventory cache entry 2.5 MB. Actual agent consumption remains unmeasured.
