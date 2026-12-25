# Union Eyes — you are here

This page was written against `main` at **`30a11767d`** (2026-11-28), the Step 2 programme and the registry on the branch that carries it.
`apps/union-eyes/lib/reality/__tests__/programme-readme.test.ts` checks the counts, flags and gate below against their sources.

If you are about to change Union Eyes, read this page, then
[`reality-remediation/25_UE_SAAS_OPERATIONAL_READINESS_RERUN.md`](reality-remediation/25_UE_SAAS_OPERATIONAL_READINESS_RERUN.md)
(current gate ruling), then
[`../../apps/union-eyes/lib/reality/capability-registry.ts`](../../apps/union-eyes/lib/reality/capability-registry.ts).

## 1. What Union Eyes is

Union Eyes is labour continuity and governance infrastructure for unions and
labour organizations — assignment/case continuity, deadline tracking,
audit-evidenced governance, and institutional-memory preservation across
representative and leadership transitions. It is **not** general intake-
management software and it is **not** sold as "the Nzila OS" — Union Eyes is
the current commercial spine's near-term-revenue lane; NzilaOS itself is
internal acceleration IP, not a directly sold product. See
[`../CIVIC_OCI_ALIGNMENT.md`](../CIVIC_OCI_ALIGNMENT.md) for the second
(cautious, public-institution) commercial lane.

**Dues boundary (owner decision, closed).** Dues and per-capita remittances are handled in an
external system. Union Eyes reflects the data it holds — read-only, with an honest empty or failed
state — and does not collect, calculate, remit, reconcile, submit or export dues, and does not build a
dues or remittance ledger of its own. A dues screen is either a reflection of rows that exist or it is
absent. The registry entries `UE-DUES-DIRECT-PAYMENT` and `UE-FIN-AFFILIATE-REMITTANCES` record it.

## 2. Gate status

**`UE_SAAS_OPERATIONAL_READINESS` = `NO_GO — RUNTIME_PROOF_REQUIRED`.**

The ruling is in
[`reality-remediation/25_UE_SAAS_OPERATIONAL_READINESS_RERUN.md`](reality-remediation/25_UE_SAAS_OPERATIONAL_READINESS_RERUN.md)
(2026-08-31, audited SHA `0a2c9fa0b`). It replaced file 24, which stays unmodified as the historical record. No later ruling exists. The
gate is not held by a known source defect of that audit: it is held because the deployed proofs have not been collected.

What has happened since that ruling:

- **Runtime acceptance** started in
  [`26_UE_PHASE3A_RUNTIME_ACCEPTANCE.md`](reality-remediation/26_UE_PHASE3A_RUNTIME_ACCEPTANCE.md) and recorded a tenant-isolation failure on
  the staging database of that time. It is a September 2026 ledger about an earlier staging app.
- **Step 1** (source engineering, PR 1309) was accepted at `b00a3624619be09aa77cd201fa7fe8a8c16b21f3`. The register records it as not merged and
  not deployed. PR 1309 is in the repository this one was moved from. Here the same history, with the Step 2 corrections, is
  [PR 27](https://github.com/anungisa/nzila-os/pull/27); wherever a Step 2 document says "integrate PR 1309", that is the pull request to
  merge. Recording the substitution in the frozen plan is the owner's decision.
- **Step 2** (staging qualification) is planned and has started. Its flags, from
  [`step2/UE_STEP2_ACCEPTANCE_REGISTER.json`](step2/UE_STEP2_ACCEPTANCE_REGISTER.json):

| Flag | Value |
| --- | --- |
| `STEP_2_PLANNING_COMPLETE` | YES |
| `STEP_2_ENGINEERING_COMPLETE` | NO |
| `STEP_2_ACCEPTED` | NO |
| `S2.02_PREIMAGE_COMPLETE` | NO |
| `STAGING_GO` | HELD |
| `PRODUCTION_GO` | HELD |

The next step is blocker **B1** of the staging preimage: the installer receipt has not been read. See
[`step2/UE_STEP2_DEPLOYMENT_AND_DATA_PLAN.md`](step2/UE_STEP2_DEPLOYMENT_AND_DATA_PLAN.md).

## 3. Capability registry

The single machine-readable source of truth for what each Union Eyes
capability actually does is
[`apps/union-eyes/lib/reality/capability-registry.ts`](../../apps/union-eyes/lib/reality/capability-registry.ts).

It holds **218 entries, of which 2 are `REAL`**. It is not an inventory of every navigation destination. Every `/api/**` route has an
owner in it: an entry that names the route, or the product area of its folder
([`apps/union-eyes/lib/reality/served-areas.ts`](../../apps/union-eyes/lib/reality/served-areas.ts)). An area states what limits a whole
folder; where a capability has an entry of its own, that entry is the more precise statement.
`apps/union-eyes/lib/reality/__tests__/served-route-registry-coverage.test.ts` fails for a route without an owner.

Allowed capability states, and only these:
`REAL | LIMITED | DEGRADED | DISABLED | DEMO_ONLY | NOT_IMPLEMENTED | DEPRECATED | REMOVED`.
Never write `PROVEN_IN_STAGING`, `complete`, `green`, `ready`, or `delivered`
anywhere in this programme unless every listed proof is on file.

## 4. Open increment (in order)

1. Step 2, in the order of [`step2/UE_STEP2_EXECUTION_ORDER.md`](step2/UE_STEP2_EXECUTION_ORDER.md): the preimage (B1), the integration of
   PR 1309, the rehearsal, the staging cutover, and then the deployed proofs of identity, casework, workers, performance, recovery and
   accessibility. They include the `REQUIRED_BEFORE_SAAS_PASS` rows of file 25 §6.
2. Rerun the ledger against the qualified `main` SHA before the gate is evaluated again.
3. Only after that rerun reads `PASS`: Phase 3B (recording environment, LIUNA fixtures, recording
   identities, recording certification artifacts).

## 5. Explicitly parked (not this increment)

Native dues engine (closed — dues are handled in an external system, see §1) · bulk import · federation/cross-local rollup for executive/governance
roles · institutional-memory nav wiring (`/dashboard/institutional-memory` exists but is not in
any persona's canonical navigation) · the capability-registry backfill · stub
programme waves 8–13 (see `reality-remediation/`) · CourtLens / Flow go-to-market motions (these
are portfolio inventory, not part of the current two-lane commercial spine — see
[`../CIVIC_OCI_ALIGNMENT.md`](../CIVIC_OCI_ALIGNMENT.md) and
[`../../governance/portfolio/README.md`](../../governance/portfolio/README.md)).

## 6. Links

- Phase 1 authoritative indexes: `PHASE_1_AUTHORITATIVE_INDEXES.md` (`PHASE_1_AUTHORITATIVE_INDEXES.md`, not committed; see docs/union-eyes/EVIDENCE_OFFLOAD_MANIFEST.json)
- Programme charter: [`reality-remediation/00_PROGRAM_CHARTER.md`](reality-remediation/00_PROGRAM_CHARTER.md)
- Current gate: [`reality-remediation/25_UE_SAAS_OPERATIONAL_READINESS_RERUN.md`](reality-remediation/25_UE_SAAS_OPERATIONAL_READINESS_RERUN.md)
  (supersedes [`24_UE_SAAS_OPERATIONAL_READINESS_AUDIT.md`](reality-remediation/24_UE_SAAS_OPERATIONAL_READINESS_AUDIT.md),
  left unmodified as historical record)
- Findings register: [`reality-remediation/04_FINDINGS_AND_DISPOSITIONS.md`](reality-remediation/04_FINDINGS_AND_DISPOSITIONS.md)
- Anti-theatre baseline: [`reality-remediation/16_ANTI_THEATRE_BASELINE.md`](reality-remediation/16_ANTI_THEATRE_BASELINE.md)
- Capability registry: [`../../apps/union-eyes/lib/reality/capability-registry.ts`](../../apps/union-eyes/lib/reality/capability-registry.ts)
- Portfolio catalog entry: [`../../governance/portfolio/product-catalog.json`](../../governance/portfolio/product-catalog.json) (`id: "union-eyes"`)
- Maturity file: [`../../apps/union-eyes/maturity.json`](../../apps/union-eyes/maturity.json)
- Repo architecture: [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md)
- Agent operating rules: [`../../AGENTS.md`](../../AGENTS.md)
- Reality-remediation folder map: [`reality-remediation/`](reality-remediation/) (numbered ledgers 00–25;
  05/08/09/10/11/12/13/14 are stamped `STUB / NOT MAINTAINED`; 21/22 are archived under
  [`reality-remediation/archive/`](reality-remediation/archive/))
