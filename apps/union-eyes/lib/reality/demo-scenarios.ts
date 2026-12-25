/**
 * The ten synthetic demonstration scenarios (UEQ-UX-05), as approved in the frozen CIU procurement evidence and demonstration
 * script (02-qualification FROZEN_REQUIREMENT_REGISTER UX-05, "Demo rehearsal script"). The `script` of each is that text,
 * verbatim. A scenario binds the executable evidence that already exercises its persisted outcome and names what is still
 * missing for a rehearsal.
 *
 * A rehearsal is the scenario run against the bound candidate in both official languages at mobile and desktop widths, with
 * exact SHA, environment, actor capacity, expected and actual result and an HTTP/DB receipt, and no manual database
 * manipulation. None has been rehearsed: `rehearsal` stays NOT_REHEARSED until such a receipt exists. Recording and
 * certification are Phase 3B and stay closed while UE_SAAS_OPERATIONAL_READINESS is NO_GO. No scenario uses prospect data.
 */

export type DemoScenarioId = `Demo-${'01' | '02' | '03' | '04' | '05' | '06' | '07' | '08' | '09' | '10'}`

export interface DemoEvidence {
  /** Path from apps/union-eyes. */
  file: string
  kind: 'native' | 'pglite' | 'unit' | 'browser' | 'runtime'
  /** What in the scenario this evidence persists or refuses. */
  covers: string
}

export interface DemoScenario {
  id: DemoScenarioId
  persona: string
  script: string
  startingState: string
  expectedOutcome: string
  /** The refusal the scenario must show. */
  negative: string
  evidence: DemoEvidence[]
  /** What a rehearsal still needs beyond the bound evidence. */
  residual: string[]
  rehearsal: 'NOT_REHEARSED'
}

export const DEMO_REHEARSAL_MATRIX = {
  locales: ['en-CA', 'fr-CA'],
  viewports: [{ name: 'mobile', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }],
  receipt: ['candidateSha', 'buildEnvironment', 'actorCapacity', 'expected', 'actual', 'httpOrDbReceipt'],
} as const

const BROWSER_REHEARSAL = 'browser rehearsal at the bound candidate in en-CA and fr-CA at 390px and desktop, with receipts'

export const DEMO_SCENARIOS: readonly DemoScenario[] = [
  {
    id: 'Demo-01',
    persona: 'member',
    script: 'bilingual mobile login, request assistance, receive safe acknowledgment; deny another member case.',
    startingState: 'An active synthetic member of a synthetic local with no open case.',
    expectedOutcome: 'A tenant-bound intake/case owned by the member with an acknowledgment that exposes no other party.',
    negative: 'The member cannot open, list or attach to another member\'s case.',
    evidence: [
      { file: 'e2e/permission-boundaries.spec.ts', kind: 'browser', covers: 'a colleague with no part in a case can neither list nor read it' },
      { file: 'e2e/runtime/01-foundation-and-case-journey.spec.ts', kind: 'runtime', covers: 'member files a case on the running application' },
      { file: 'db/__tests__/case-procedure-sources.postgres.test.ts', kind: 'native', covers: 'member intake admitted; another member, tenant and forged classification refused' },
      { file: 'db/__tests__/message-lifecycle.postgres.test.ts', kind: 'native', covers: 'member conversation tenant- and assignment-bound' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-02',
    persona: 'steward',
    script: 'triage, valid mandate assignment, group consent, attach classified synthetic evidence; deny unrelated case.',
    startingState: 'A submitted synthetic case in the steward\'s local; the steward holds a live handler relationship.',
    expectedOutcome: 'The case is triaged and assigned under a live mandate, classified evidence is admitted with its audit.',
    negative: 'A steward without a relationship to the case reaches nothing of it.',
    evidence: [
      { file: 'e2e/runtime/03-intake-triage-assignment.spec.ts', kind: 'runtime', covers: 'intake, triage and assignment on the running application' },
      { file: 'e2e/runtime/24-frozen-group-evidence-demo.spec.ts', kind: 'runtime', covers: 'actual metadata-only group triage, independently mandated primary steward assignment, individually referenced synthetic documentary consent, real scanned classified evidence and exact-byte download, EN/FR desktop/tablet/mobile source cohort; not executed or externally attested' },
      { file: 'db/__tests__/grievances-routes.postgres.test.ts', kind: 'native', covers: 'assignment, evidence upload with scan, refusal without authority' },
      { file: 'lib/representation-workflows/__tests__/service.pglite.test.ts', kind: 'pglite', covers: 'group filing remains unready until each participant records consent; withdrawal preserves the remaining participants and consent history' },
      { file: 'db/__tests__/case-procedure-sources.postgres.test.ts', kind: 'native', covers: 'staff evidence admitted under current case authority' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-03',
    persona: 'branch executive',
    script: 'approve authorized transmittal, local aggregate, member transfer; deny other branch.',
    startingState: 'A synthetic branch with members, cases and a pending transfer.',
    expectedOutcome: 'An effective-dated transfer recorded with its audit; the branch aggregate counts only its own records.',
    negative: 'Another branch\'s members, cases and aggregates are refused.',
    evidence: [
      { file: 'e2e/runtime/17-packet-lifecycle-accessibility.spec.ts', kind: 'runtime', covers: 'real governed exact transmittal, accepted case-signing delegation, immutable archive digest, independent acknowledgement, actual separately onboarded documentary transfer, caller-authorized local aggregate and EN/FR keyboard/axe source cohort; not rehearsed or institutionally attested' },
      { file: 'e2e/helpers/frozen-demo-source-recipes.ts', kind: 'runtime', covers: 'clean-candidate bounded recipe joining served transmittal to explicit owned native transfer/aggregate/tenant refusals; execution pending' },
      { file: 'db/__tests__/member-lifecycle-facts.postgres.test.ts', kind: 'native', covers: 'effective-dated member transfer and lifecycle facts' },
      { file: 'db/__tests__/dashboard-reads.postgres.test.ts', kind: 'native', covers: 'organization-scoped aggregates' },
      { file: 'db/__tests__/tenant-isolation-remediation.postgres.test.ts', kind: 'native', covers: 'other organizations refused under FORCE RLS' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-04',
    persona: 'national labour-relations officer',
    script: 'accept scoped referral, complete timeline, exact policy/calendar trace and approved evidence export; deny unrelated privileged material.',
    startingState: 'A synthetic local case referred to the national level under the governed referral procedure.',
    expectedOutcome: 'The referral is accepted within its scope, the timeline and deadline trace are complete and the evidence export is approved and digested.',
    negative: 'Privileged material of an unrelated case is not readable or exportable.',
    evidence: [
      { file: 'e2e/runtime/20-frozen-referral-demo.spec.ts', kind: 'runtime', covers: 'joined actual HTTP/browser internal scoped professional referral, independently adopted synthetic policy/calendar trace, exact approved archive and unrelated-file refusal; external institutional/national referral and privileged-content admission remain separate evidence' },
      { file: 'db/__tests__/case-procedure-sources.postgres.test.ts', kind: 'native', covers: 'governed referral; formal view retained; archived-primary submission refused' },
      { file: 'db/__tests__/deadline-dashboard.postgres.test.ts', kind: 'native', covers: 'deadline trace in the organization\'s calendar' },
      { file: 'lib/__tests__/evidence-export.lifecycle.test.ts', kind: 'unit', covers: 'evidence export lifecycle' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-05',
    persona: 'national executive',
    script: '22-branch aggregate, workload and policy oversight without bulk case access.',
    startingState: 'A synthetic national body with 22 synthetic branches.',
    expectedOutcome: 'De-identified aggregates and workload across the branches; no case content.',
    negative: 'Bulk case access from the national executive context is refused.',
    evidence: [
      { file: 'e2e/runtime/23-frozen-national-reporting-demo.spec.ts', kind: 'runtime', covers: 'joined actual supported HTTP critical-two adoption by independent current named principals on all22branches, source-computed immutable publication and exact national count bands, real EN/FR responsive browser readback and bulk case refusal; execution evidence required' },
      { file: 'db/__tests__/case-matter-rollup.postgres.test.ts', kind: 'native', covers: 'de-identified roll-up across organizations' },
      { file: 'scripts/provisioning/__tests__/synthetic-dataset.test.ts', kind: 'unit', covers: 'reusable deterministic 22-branch national and CI datasets, exact member/case/bargaining-group counts, bilingual synthetic identities and independent unrelated tenant' },
      { file: 'db/__tests__/platform-dashboards.postgres.test.ts', kind: 'native', covers: 'platform aggregates without case rows' },
      { file: 'e2e/runtime/07-dashboard-stats-scope.spec.ts', kind: 'runtime', covers: 'dashboard statistics scope on the running application' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-06',
    persona: 'membership administrator',
    script: 'import and reconcile synthetic external identities, ambiguous match quarantined, transfer/eligibility history.',
    startingState: 'A synthetic member roster and an external identity crosswalk with one ambiguous person.',
    expectedOutcome: 'Resolved identities linked; the ambiguous person quarantined for review; transfer and eligibility history kept.',
    negative: 'No imported person is linked to more than one member or confers authority.',
    evidence: [
      { file: 'e2e/runtime/19-frozen-import-demos.spec.ts', kind: 'runtime', covers: 'joined actual HTTP/browser governed crosswalk, ambiguous quarantine, same-importer review refusal, retained documentary transfer and eligibility history; no account or office authority is minted' },
      { file: 'db/__tests__/batch-ingest.postgres.test.ts', kind: 'native', covers: 'governed identity resolution and quarantine (MIG-06)' },
      { file: 'db/__tests__/member-import-identity.postgres.test.ts', kind: 'native', covers: 'member import identity' },
      { file: 'db/__tests__/member-lifecycle-facts.postgres.test.ts', kind: 'native', covers: 'transfer and eligibility history' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-07',
    persona: 'implementation administrator',
    script: 'upload approved synthetic batch, preview mapping, reject invalid row, commit through authorized writer, reconcile counts/digests, replay without duplicate; show only qualified persistence.',
    startingState: 'A declared synthetic source manifest and batch.',
    expectedOutcome: 'Dry-run preview writes nothing; the commit persists through the authorized writer; counts and digests reconcile; a replay adds no duplicate.',
    negative: 'An invalid row writes nothing; another organization cannot import against the manifest.',
    evidence: [
      { file: 'e2e/runtime/19-frozen-import-demos.spec.ts', kind: 'runtime', covers: 'joined actual HTTP/browser declared synthetic batch, mapped read-only preview, invalid/foreign zero-write refusal, authorized persistence, independently read sealed count/digests and duplicate-free re-import; not migration acceptance' },
      { file: 'db/__tests__/batch-ingest.postgres.test.ts', kind: 'native', covers: 'dry run, invalid row, manifest reconciliation, idempotent re-import, governed replay' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-08',
    persona: 'governance officer',
    script: 'committee appointment, result certification and succession; demonstrate draft or external result workflow only as qualified.',
    startingState: 'A synthetic committee with an election result awaiting certification.',
    expectedOutcome: 'Appointment and certified result recorded; succession applied through the authority kernel.',
    negative: 'An uncertified or external result confers no office.',
    evidence: [
      { file: 'e2e/runtime/21-frozen-governance-demo.spec.ts', kind: 'runtime', covers: 'actual confidential committee documentary appointment and uncertified draft workflow with request-body grant refusal and no office conferred; genuine certified-result authority is separate' },
      { file: 'e2e/runtime/14-governed-authority-contexts.spec.ts', kind: 'runtime', covers: 'actual independent appointment approval and atomic office succession ceremony; not an external council-result certification' },
      { file: 'db/__tests__/election-certificate-succession.native.test.ts', kind: 'native', covers: 'result certification and succession' },
      { file: 'db/__tests__/governed-matters.postgres.test.ts', kind: 'native', covers: 'governed decisions under adopted policy' },
      { file: 'db/__tests__/governance-trusteeship-routes.postgres.test.ts', kind: 'native', covers: 'trusteeship lifecycle' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-09',
    persona: 'negative live gates',
    script: 'revoked authority, tenant swap, absent finance mandate, restricted voting and counsel activation fail closed.',
    startingState: 'Synthetic actors whose authority is revoked, swapped, absent or restricted.',
    expectedOutcome: 'Every gate refuses and records nothing it should not.',
    negative: 'All five gates fail closed.',
    evidence: [
      { file: 'e2e/runtime/18-frozen-negative-demo.spec.ts', kind: 'runtime', covers: 'one current served cohort for revoked routing, tenant swap, absent finance authority, restricted voting and counsel gateway refusal with immutable row hashes; not rehearsed' },
      { file: 'e2e/helpers/frozen-demo-source-recipes.ts', kind: 'runtime', covers: 'source recipe binds actual HTTP negative cohort to current revocation and missing-counsel-verifier components; not a live counsel activation claim' },
      { file: 'e2e/permission-boundaries.spec.ts', kind: 'browser', covers: 'permission boundaries in the browser' },
      { file: 'db/__tests__/tenant-isolation-remediation.postgres.test.ts', kind: 'native', covers: 'tenant swap refused' },
      { file: 'db/__tests__/authority-kernel-revocation.pglite.test.ts', kind: 'pglite', covers: 'revoked authority' },
      { file: 'e2e/runtime/09-external-counsel-read-path.spec.ts', kind: 'runtime', covers: 'counsel read path' },
    ],
    residual: [BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
  {
    id: 'Demo-10',
    persona: 'operations',
    script: 'service status, auditable evidence receipts, restore/rollback evidence and support handoff; no claim based on mock.',
    startingState: 'The bound candidate running with its operational controls.',
    expectedOutcome: 'Service status from live probes, audited evidence receipts, managed forward-upgrade and restore receipts, governed support access.',
    negative: 'No status is asserted from a mock or a stale report.',
    evidence: [
      { file: 'e2e/runtime/22-frozen-operations-demo.spec.ts', kind: 'runtime', covers: 'joined actual live probes, controlled persisted inbox and audit readback, low-severity incident closure, independent purpose-specific support consent/revocation, and genuine signed current-candidate executed owned restore evidence; managed/production and served HTTP recovery are not inferred' },
      { file: 'db/__tests__/operational-controls.postgres.test.ts', kind: 'native', covers: 'incidents, support grants, paging and diagnostics' },
      { file: 'db/__tests__/support-access.postgres.test.ts', kind: 'native', covers: 'governed support access and emergency review' },
      { file: 'e2e/runtime/02-persistence-after-restart.spec.ts', kind: 'runtime', covers: 'actual filing/triage/finance persistence only when source-owned restart phase verifies original preparation, measured original child exit and same-artifact replacement child' },
    ],
    residual: ['genuine managed forward-upgrade and rollback receipts remain required; the owned-local signed recovery drill does not attest managed production or served HTTP recovery', BROWSER_REHEARSAL],
    rehearsal: 'NOT_REHEARSED',
  },
]
