// ─── @nzila/sage-core — composed K1–K8 institutional contract store ─────────
// One in-process runtime per fictional institution/workspace. Snapshot/restore
// exists so operator surfaces can persist SAGE-owned state. Fictional only.
// CLEAR adds no score.

import { SageAccountabilityChainService } from './accountability-chain'
import { SageClearMethodService } from './clear-method'
import { SageDecisionAndAdoptionService } from './decision-adoption'
import { SageExportAndExitService, type SageExportAndExitSnapshot } from './export-and-exit'
import { SageInstitutionConfigurationService, type SageInstitutionConfigurationSnapshot } from './institution-configuration'
import {
  SageInstitutionalAuthorityService,
  type SageInstitutionalAuthoritySnapshot,
} from './institutional-authority'
import { SageInstitutionalLegalHoldRegistry } from './institutional-legal-hold'
import type { SageInstitutionalLegalHold } from './institutional-legal-hold'
import { SageInterpretiveChainService, type SageInterpretiveClaim } from './interpretive-chain'
import { SageSourceAttestationService, type SageSourceAttestation } from './source-attestation'
import type { SageAccountabilityChain } from './accountability-chain'
import type { SageClearQuestion } from './clear-method'
import type { SageInstitutionalDecisionRecord } from './decision-adoption'

export type SageInstitutionalContractSnapshot = {
  authority: SageInstitutionalAuthoritySnapshot
  holds: SageInstitutionalLegalHold[]
  sources: SageSourceAttestation[]
  claims: SageInterpretiveClaim[]
  decisions: SageInstitutionalDecisionRecord[]
  chains: SageAccountabilityChain[]
  questions: SageClearQuestion[]
  configuration: SageInstitutionConfigurationSnapshot
  exportExit: SageExportAndExitSnapshot
}

export class SageInstitutionalContractStore {
  readonly holds = new SageInstitutionalLegalHoldRegistry()
  readonly authority = new SageInstitutionalAuthorityService(this.holds)
  readonly sources = new SageSourceAttestationService(this.authority, this.holds)
  readonly interpretations = new SageInterpretiveChainService(this.authority, this.sources, this.holds)
  readonly decisions = new SageDecisionAndAdoptionService(this.authority, this.holds)
  readonly accountability = new SageAccountabilityChainService(
    this.authority,
    this.sources,
    this.interpretations,
    this.decisions,
    this.holds,
  )
  readonly clear = new SageClearMethodService(this.holds)
  readonly configuration = new SageInstitutionConfigurationService(this.authority, this.holds)
  readonly exportExit = new SageExportAndExitService(this.authority, this.sources, this.holds)

  snapshot(): SageInstitutionalContractSnapshot {
    return {
      authority: this.authority.snapshot(),
      holds: this.holds.snapshot(),
      sources: this.sources.snapshot(),
      claims: this.interpretations.snapshot(),
      decisions: this.decisions.snapshot(),
      chains: this.accountability.snapshot(),
      questions: this.clear.snapshot(),
      configuration: this.configuration.snapshot(),
      exportExit: this.exportExit.snapshot(),
    }
  }

  restore(snapshot: SageInstitutionalContractSnapshot): void {
    this.holds.restore(snapshot.holds)
    this.authority.restore(snapshot.authority)
    this.sources.restore(snapshot.sources)
    this.interpretations.restore(snapshot.claims)
    this.decisions.restore(snapshot.decisions)
    this.accountability.restore(snapshot.chains)
    this.clear.restore(snapshot.questions)
    this.configuration.restore(snapshot.configuration)
    this.exportExit.restore(snapshot.exportExit)
  }
}
