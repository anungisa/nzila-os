/** Closed current-constructor SOURCE owners, not registered migrations.
 * These older declarations have no output in the fixed followon generator.
 * Never derive this population from SQL headers, a directory or a target. */
import type { PgTable } from 'drizzle-orm/pg-core'
import { decisionProofAttemptEvents, decisionProofRecoveryAttempts, decisionProofRecoveryRequests } from '../../db/schema/decision-proof-recovery-schema'
import { decisionProofObligations } from '../../db/schema/decision-proof-obligations-schema'
import { healthSafetyIncidentBindings } from '../../db/schema/domains/health-safety/health-safety-schema'
import { healthSafetyCommitteeCaseContexts, healthSafetyIntakeFollowups } from '../../db/schema/health-safety-workflows'
import { ueIngestionHistoricalArtefacts, ueIngestionReconciliationItems } from '../../db/schema/ingestion-schema'
import { institutionExitReceipts, institutionExitRequests } from '../../db/schema/institution-exit-schema'
import { ueLegalHolds, uePrivacyIncidentNotices, ueRetentionDispositions } from '../../db/schema/domains/infrastructure/retention'
import { ueOperationalIncidents } from '../../db/schema/domains/infrastructure/operational-controls'
import { ueSupportEmergencyAccess } from '../../db/schema/domains/infrastructure/support-access'
import { tenantExitArtifacts, tenantExitRequests } from '../../db/schema/tenant-exit-schema'
import { ueTenantExitExportParts, ueTenantExitProgrammes } from '../../db/schema/domains/infrastructure/tenant-exit-programmes'

export const CANONICAL_CONSTRUCTOR_DECLARATIONS_PATH = 'apps/union-eyes/scripts/bootstrap-v2/canonical-constructor-declarations.ts'
export interface CanonicalConstructorDeclaration { source: string; symbol: string; table: PgTable }
const declaration = (file: string, symbol: string, table: PgTable): Readonly<CanonicalConstructorDeclaration> =>
  Object.freeze({ source: 'apps/union-eyes/db/schema/' + file + '.ts', symbol, table })
const declarations = Object.freeze([
  declaration('decision-proof-recovery-schema', 'decisionProofAttemptEvents', decisionProofAttemptEvents),
  declaration('decision-proof-recovery-schema', 'decisionProofRecoveryAttempts', decisionProofRecoveryAttempts),
  declaration('decision-proof-recovery-schema', 'decisionProofRecoveryRequests', decisionProofRecoveryRequests),
  declaration('decision-proof-obligations-schema', 'decisionProofObligations', decisionProofObligations),
  declaration('domains/health-safety/health-safety-schema', 'healthSafetyIncidentBindings', healthSafetyIncidentBindings),
  declaration('health-safety-workflows', 'healthSafetyCommitteeCaseContexts', healthSafetyCommitteeCaseContexts),
  declaration('health-safety-workflows', 'healthSafetyIntakeFollowups', healthSafetyIntakeFollowups),
  declaration('ingestion-schema', 'ueIngestionHistoricalArtefacts', ueIngestionHistoricalArtefacts),
  declaration('ingestion-schema', 'ueIngestionReconciliationItems', ueIngestionReconciliationItems),
  declaration('institution-exit-schema', 'institutionExitReceipts', institutionExitReceipts),
  declaration('institution-exit-schema', 'institutionExitRequests', institutionExitRequests),
  declaration('domains/infrastructure/retention', 'ueLegalHolds', ueLegalHolds),
  declaration('domains/infrastructure/retention', 'uePrivacyIncidentNotices', uePrivacyIncidentNotices),
  declaration('domains/infrastructure/retention', 'ueRetentionDispositions', ueRetentionDispositions),
  declaration('domains/infrastructure/operational-controls', 'ueOperationalIncidents', ueOperationalIncidents),
  declaration('domains/infrastructure/support-access', 'ueSupportEmergencyAccess', ueSupportEmergencyAccess),
  declaration('tenant-exit-schema', 'tenantExitArtifacts', tenantExitArtifacts),
  declaration('tenant-exit-schema', 'tenantExitRequests', tenantExitRequests),
  declaration('domains/infrastructure/tenant-exit-programmes', 'ueTenantExitExportParts', ueTenantExitExportParts),
  declaration('domains/infrastructure/tenant-exit-programmes', 'ueTenantExitProgrammes', ueTenantExitProgrammes),
])
export const canonicalConstructorDeclarations = () => declarations
