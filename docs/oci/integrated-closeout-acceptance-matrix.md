# OCI integrated closeout acceptance matrix — candidate

Baseline: 1429766b7aa1b5a7d049eb783d95a11b8df073c1. OCRA frozen; no P5, scoring doctrine changes, merge, production activation or independent acceptance claims.

| Gate | Source capability / required proof | Disposition |
|---|---|---|
| C01.5-P | Portable exercise evidence: current-at-event signatures, exact challenge and response commitments, unique chained decisions, separate verified sidecar | Implemented; targeted CI pending. Source journal must be independently reconstructed; active register adoption and distributed reconciliation not implemented. |
| C01.5-D | All three full restored archive directories independently match the pinned manifest, under selected custody and catalog | Byte-verification command implemented; real disconnected exercise, observed successive decryption and semantic/operational verification still required. |
| C01.5-E | Self-contained authorized encrypted epoch transfer, original constitutional proofs, grant and revocation state bound to new recipient | Implemented bounded self-contained epoch evidence packaging and segmented recipient-bound seal/open with signed exact grant and independently pinned revocation checkpoint. CI pending. Source registry activation and distributed freshness remain external; no automatic grant issuance. |
| C01.5-T | Trusted RFC3161 evidence timestamp with independently pinned TSA trust | Timestamp primitive implemented; valid TSA positive fixture and full historical signature/key lifecycle qualification remain open. No historical clock override. |
| C01.5-S | Ordered bounded segment manifest, exact lengths/hashes, path and inventory refusal | Implemented; targeted CI pending. No database segmentation or evidence rollover; 128 MiB journal / 96 MiB evidence limits remain. |
| C01.5-X | Disconnected live institutional exercise: no original provider, scoped authorized data, distinct custodians, measured restoration and continuity outcomes | External institution-run evidence required. Do not infer this from synthetic CI. |
| C01.5-A | Independent legal/governance and operational acceptance, full inherited repository gates, review and explicit adoption | Not accepted. |

## Mandatory adversarial review

- Treat source and output directories as private, quiescent, trusted local storage. No secret-key collection.
- Independent current pins cannot be replaced by sender receipts. Signed historical events do not establish freshness.
- Candidate segmented transport may contain sensitive plaintext; do not transmit it without a separate verified recipient-bound authorization. Partial output is not acceptance.
- Original epoch proofs, release decisions and exercise sidecars are separate components; no silent migration of active grants, credentials or mandates.
- Trusted timestamp asserts existence by a verified time, not proof that a signer's key was valid or uncompromised at signing time.
- Operational exercise must record real custody, actual recovery, dependency loss, semantic validation, RTO/RPO, exceptions and independent review. No synthetic evidence substitution.

## Qualification

Exact-head targeted regression workflow, no test-count waiver. Existing full-repository and independent acceptance gates remain intact. Reviewers must identify gaps above rather than accept a dashboard status as evidence.
