import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SAGE_CLEAR_PILLARS } from './clear-method'
import {
  SAGE_CANONICAL_BILINGUAL_VOCABULARY,
  SAGE_OCI_METHOD_VERSION,
  SAGE_OCI_PHASES,
  SAGE_OCRA_ROLE,
  SAGE_UE_PARITY_LIMITATION,
  assertBilingualSemanticParity,
  assertCanonicalMethod,
  assertClearVocabularyBound,
  assertFivePhases,
  canonicalMethodContract,
  canonicalMethodDigest,
  parseUeMethodSpineFromSource,
  resolveAuthorizationFromLabel,
} from './canonical-method'

const here = dirname(fileURLToPath(import.meta.url))
const ueMethodPath = resolve(here, '../../../apps/union-eyes/lib/oci/frameworks/index.ts')
const ueFixturesPath = resolve(here, '../../../apps/union-eyes/lib/integration/__fixtures__/ociFixtures.ts')

describe('K8 CanonicalMethod', () => {
  it('pins OCI method 1.1, five phases, and OCRA Recognition ownership', () => {
    const contract = canonicalMethodContract()
    expect(contract.ociMethodVersion).toBe('1.1')
    expect(SAGE_OCI_METHOD_VERSION).toBe('1.1')
    expect(contract.ociExpansion).toBe('Organizational Continuity Intelligence')
    expect(contract.ocraRole).toBe(SAGE_OCRA_ROLE)
    expect(contract.ocraOwnsRecognitionScore).toBe(true)
    expect(contract.clearAddsScore).toBe(false)
    expect(contract.secondAssessmentClock).toBe(false)
    expect(contract.phases).toHaveLength(5)
    assertFivePhases(SAGE_OCI_PHASES)
    expect(contract.fictionalLabel).toBe('FICTIONAL')
    expect(canonicalMethodDigest()).toHaveLength(64)
  })

  it('binds CLEAR five pillars and four-tier rubric without adding a score', () => {
    const contract = canonicalMethodContract()
    expect([...contract.clearPillars]).toEqual([...SAGE_CLEAR_PILLARS])
    expect([...contract.clearTiers]).toEqual([1, 2, 3, 4])
    assertClearVocabularyBound()
    expect(() =>
      assertCanonicalMethod({ ...contract, clearAddsScore: true }, 'K8 contract'),
    ).toThrow(SageServiceError)
    expect(() =>
      assertCanonicalMethod({ ...contract, clearScore: 12 }, 'K8 contract'),
    ).toThrow(/score/)
  })

  it('BIL-01 translated labels mean identical authorizations', () => {
    assertBilingualSemanticParity()
    expect(resolveAuthorizationFromLabel('en-CA', 'Adopt')).toBe('adopt')
    expect(resolveAuthorizationFromLabel('fr-CA', 'Adopter')).toBe('adopt')
    expect(resolveAuthorizationFromLabel('en-CA', 'Withdraw consent')).toBe(
      resolveAuthorizationFromLabel('fr-CA', 'Retirer le consentement'),
    )
    expect(SAGE_CANONICAL_BILINGUAL_VOCABULARY.every((term) => term.enCa !== term.frCa)).toBe(true)
  })

  it('reads the UE five-phase spine as text without importing UE runtime or writing UE source', () => {
    const source = readFileSync(ueMethodPath, 'utf8')
    const parsed = parseUeMethodSpineFromSource(source)
    expect(parsed.doctrineVersion === '1.1.0' || parsed.doctrineVersion === '1.1').toBe(true)
    assertFivePhases(parsed.phases)
    expect(parsed.phases.map((phase) => phase.id)).toEqual(SAGE_OCI_PHASES.map((phase) => phase.id))
  })

  it('records that UE-executed scoring fixtures cannot be consumed without UE runtime import', () => {
    const fixtureSource = readFileSync(ueFixturesPath, 'utf8')
    expect(fixtureSource).toMatch(/from '\.\.\/\.\.\/icra\/scoring'/)
    expect(SAGE_UE_PARITY_LIMITATION.ueExecutedScoringFixturesConsumed).toBe(false)
    expect(SAGE_UE_PARITY_LIMITATION.ueRuntimeImported).toBe(false)
    expect(SAGE_UE_PARITY_LIMITATION.ueSourceChanged).toBe(false)
    expect(SAGE_UE_PARITY_LIMITATION.reason).toMatch(/SAGE therefore proves method-contract parity/)
  })

  it('refuses a second assessment clock or competing recognition score', () => {
    const contract = canonicalMethodContract()
    expect(() =>
      assertCanonicalMethod({ ...contract, secondAssessmentClock: true }, 'K8 contract'),
    ).toThrow(/second assessment clock/)
    expect(() =>
      assertCanonicalMethod({ ...contract, ocraScore: 80 }, 'K8 contract'),
    ).toThrow(/competing recognition/)
  })
})
