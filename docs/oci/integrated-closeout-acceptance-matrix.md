# OCI integrated closeout acceptance matrix — candidate

Baseline: 1429766b7aa1b5a7d049eb783d95a11b8df073c1. OCRA frozen; no P5, scoring doctrine changes, merge, production activation or independent acceptance claims.

| Gate | Source capability / required proof | Disposition |
|---|---|---|
| C01.5-P | Portable exercise evidence: current-at-event signatures, exact challenge and response commitments, unique chained decisions, separate verified sidecar | Portable sidecar passed at d2c5f224. Added signed current-quorum register adoption to an exclusive journal copy with exact retained-prefix verification; new CI pending. Distributed adoption remains external. |
| C01.5-D | All three full restored archive directories independently match the pinned manifest, under selected custody and catalog | Byte-verification command and synthetic actual encrypted-archive all-pair recovery test implemented; real institutional disconnected exercise, observed custody and semantic/operational verification still required. |
| C01.5-E | Self-contained authorized encrypted epoch transfer, original constitutional proofs, grant and revocation state bound to new recipient | Implemented bounded self-contained epoch evidence packaging and segmented recipient-bound seal/open with signed exact grant and independently pinned revocation checkpoint. Passed at d2c5f224. Added recipient-side newer signed revocation chain and independent current pin; new CI pending. Source registry activation and distributed freshness remain external; no automatic grant issuance. |
| C01.5-T | Trusted RFC3161 evidence timestamp with independently pinned TSA trust | RFC3161 verification and timestamp-bound signature-set verification under supplied historical key metadata implemented; positive synthetic TSA and signature fixtures added. Full historical key lifecycle/revocation truth remains external; no untrusted clock override. |
| C01.5-S | Ordered bounded segment manifest, exact lengths/hashes, path and inventory refusal | Segmented transport passed at d2c5f224. Added nonmutating capacity reporting; new CI pending. Added signed first-generation constitutional storage rollover and independent replay: new journal with fresh bounded sequence/evidence budget, exact prior database and full prior proof archive, retirement continuity. CI pending. Added bounded recursive rolled-epoch packages, repeat rollover and integrated encrypted disclosure. CI pending. Up to eight nested rollover generations under existing package/file/segment limits; signed local successor switch and retirement fencing implemented; new CI pending. Historical exercise requalification implemented separately; release/adoption registry requalification and distributed exclusivity remain open. |
| C01.5-X | Disconnected live institutional exercise: no original provider, scoped authorized data, distinct custodians, measured restoration and continuity outcomes | External institution-run evidence required. Do not infer this from synthetic CI. |
| C01.5-A | Independent legal/governance and operational acceptance, full inherited repository gates, review and explicit adoption | Not accepted. |

## Mandatory adversarial review

- Treat source and output directories as private, quiescent, trusted local storage. No secret-key collection.
- Independent current pins cannot be replaced by sender receipts. Signed historical events do not establish freshness.
- Candidate segmented transport may contain sensitive plaintext; do not transmit it without a separate verified recipient-bound authorization. Partial output is not acceptance.
- Original epoch proofs, release decisions and exercise sidecars are separate components; no silent migration of active grants, credentials or mandates.
- Trusted timestamp binds exact event, policy, keyring and detached signatures; verification uses the authenticated timestamp with supplied key metadata. This does not prove historical compromise/revocation truth, legal authority or current validity.
- Operational exercise must record real custody, actual recovery, dependency loss, semantic validation, RTO/RPO, exceptions and independent review. No synthetic evidence substitution.

## Qualification

Exact-head targeted regression workflow, no test-count waiver. Existing full-repository and independent acceptance gates remain intact. Reviewers must identify gaps above rather than accept a dashboard status as evidence.

Exact-head qualification d2c5f224: all seven jobs passed (440 targeted OCI tests), run 50706177868. Seven additional cases bring candidate inventory to 447. Do not conflate signed local candidate adoption with distributed operational activation.

Exact-head ee69aef2: all seven jobs passed (457 targeted OCI tests), run 50708188380. New six cases (463 candidate inventory). Local successor record is atomic with the old journal fence; independently pinned root and terminal route required. A copied pre-switch database, offline decryption or ungoverned external client cannot be remotely fenced.

Exact-head 67bfc3f3: all seven jobs passed (463 targeted tests), run 50709329895. Added portable signed route export/verification against recursively reconstructed terminal package and archived predecessor snapshots, and independently pinned auxiliary inventory audit of retained releases, revocations, exercises and adoption proofs. Seven additional integration cases (470 candidate tests). No historical successor SQLite byte or original switch-time package verification, no global registry completeness or activation claim. Current local pointer and external adoption remain distinct.

Added local monotonic replica observation witness: independently reconstruct full routed history; current quorum and separate replica possession signature bind exact observation and read-only scope. Compare identifies identical, forward, stale and divergent histories; only identical/forward may append under witness head CAS. Five additional cases (475 candidate inventory). Local witness is not a distributed coordinator, grants no writer authority, and cannot prove unseen external forks; past witness rows structurally hash-checked, not full historical signature replay. Key reuse across different replica refs refused locally. No production activation.

Historical reconciliation 7d81caba passed all seven jobs (470 targeted tests; run 50734860155). Replica-witness 5412d998 advanced for exact-head qualification. New candidate adds portable replay of each signed witness observation using separately preserved hash-addressed complete package/route evidence, and explicit immutable divergent observation quarantine. Independently pin both accepted head and conflict hash; no silent loss of quarantine state. Six additional cases (481 targeted inventory). A verified divergent route is contained, not reconciled by choosing a winner. No automated unfreeze, distributed coordinator, write admission or external acceptance.

Replica witness 5412d998 passed all seven jobs (475 targeted tests; run 50735578167). 023a9996 advanced for exact-head qualification. Added independent-quorum historical conflict adjudication using full quarantined witness replay, exact common-prefix/branch commitments, route-only versus substantive constitutional conflict classification, fresh independent signer families, prior replica admission invalidation and exclusive preserved dossier. Five new cases (486 targeted inventory). Does not clear quarantine, activate a new witness, converge substantive constitutional forks, prove external mandate authority or grant writes.
