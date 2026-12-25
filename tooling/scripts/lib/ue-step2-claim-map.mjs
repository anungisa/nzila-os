import assert from 'node:assert/strict'

export const FROZEN_REQUIREMENTS_SHA256 = '7fa5febec3fac234a7a5d3ae4a41de14a28ded114f9c4ea78e643322c7f9a471'

const SOURCE_STATES = new Set(['REAL', 'LIMITED', 'DEGRADED', 'DISABLED', 'DEMO_ONLY', 'NOT_IMPLEMENTED', 'DEPRECATED', 'REMOVED'])
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const sourcePath = value => {
  assert.equal(typeof value, 'string', 'A source relationship requires a path')
  const path = value.replace(/^apps\/union-eyes\//, '')
  assert.ok(path && !path.startsWith('/') && !path.split('/').includes('..'), 'Unsafe source relationship')
  return path
}

/** A derived buyer view, never a requirement/acceptance register. Registry and
 * historical closure assertions remain visible with their provenance. Neither
 * a pilot label nor any source/component status becomes production evidence.
 */
export function buildClaimEvidenceMap({ candidate, registry, requirements, closure, sourceExists }) {
  assert.ok(sha(candidate), 'Exact candidate commit required')
  assert.ok(Array.isArray(registry) && registry.length, 'Capability registry required')
  assert.ok(Array.isArray(requirements) && requirements.length === 176, 'Frozen176 requirements required')
  assert.equal(new Set(requirements.map(row => row.id)).size, 176, 'Duplicate frozen requirement')
  assert.ok(Array.isArray(closure?.rows), 'Canonical closure rows required')
  assert.equal(closure.rows.length, 176, 'Canonical closure must account for176 requirements')
  const evaluated = new Map(closure.rows.map(row => [row.id, row]))
  assert.equal(evaluated.size, 176, 'Duplicate canonical closure row')
  assert.ok(requirements.every(row => evaluated.has(row.id)), 'Closure/frozen requirement identities differ')
  assert.equal(new Set(registry.map(row => row.id)).size, registry.length, 'Duplicate capability')
  const closureCandidate = closure.summary?.candidate
  assert.ok(sha(closureCandidate), 'Closure provenance commit required')
  const currentClosure = closureCandidate === candidate
  const claims = registry.map(capability => {
    assert.ok(typeof capability.id === 'string' && capability.id && SOURCE_STATES.has(capability.state), 'Invalid registry capability')
    assert.ok(Array.isArray(capability.ownedBy) && Array.isArray(capability.evidence), 'Registry source/evidence arrays required')
    const ownedBy = capability.ownedBy.map(path => ({ path, exists: sourceExists(sourcePath(path)) === true }))
    const linked = requirements.filter(row => {
      if ((row.evidence?.capabilityRegistry ?? []).includes(capability.id)) return true
      return [...(row.evidence?.implementationPaths ?? []), ...(evaluated.get(row.id).integratedSource ?? [])]
        .some(path => typeof path === 'string' && capability.ownedBy.some(owned => sourcePath(owned) === sourcePath(path)))
    }).map(row => {
      const result = evaluated.get(row.id)
      return { id: row.id, canonicalDisposition: result.disposition,
        evidenceStatus: currentClosure ? result.dimensions?.evidenceValidity ?? 'MISSING' : 'HISTORICAL_OTHER_CANDIDATE',
        relationship: (row.evidence?.capabilityRegistry ?? []).includes(capability.id) ? 'EXPLICIT_CAPABILITY_REFERENCE' : 'SHARED_SOURCE_PATH_ONLY_NOT_CLAUSE_COVERAGE',
        tests: (result.tests ?? []).map(test => ({ file: test.file, test: test.test, kind: test.kind,
          state: currentClosure ? test.state : 'STALE_OTHER_CANDIDATE', evidence: test.evidence ?? [] })) }
    })
    const sourceVerified = capability.evidence.length > 0 && ownedBy.length > 0 && ownedBy.every(row => row.exists)
    const effectiveSourceState = sourceVerified ? capability.state : 'NOT_IMPLEMENTED'
    return { id: capability.id, title: capability.title, registryState: capability.state,
      effectiveSourceState, ownedBy, registryEvidence: [...capability.evidence], notes: capability.notes ?? '',
      readinessImpact: capability.readinessImpact ?? 'blocking', disposition: capability.disposition ?? null,
      relatedRequirements: linked,
      currentClaim: { source: sourceVerified ? `Registry records ${capability.state}; source references are present.` : 'Implementation evidence or owning source is missing; capability is unverified.',
        qualification: currentClosure ? 'SEE_EXACT_CANONICAL_REQUIREMENT_RESULTS; SOURCE_LINKS_ARE_NOT_ACCEPTANCE' : 'NO_CURRENT_CANDIDATE_CLOSURE_EVIDENCE',
        production: 'NOT_ESTABLISHED_BY_STEP2_QUALIFICATION', productionProven: false },
      limitations: ['Historical pilot, component, local and CI evidence is not production evidence.',
        'A shared owning path links sources; it does not prove every requirement clause.',
        ...(sourceVerified ? [] : ['Missing registry evidence/source cannot support a REAL claim.'])] }
  })
  return { schema: 'ue.step2.claim-evidence-map.v1', classification: 'DERIVED_VIEW_OF_EXISTING_REGISTRY_AND_CANONICAL_CLOSURE_NOT_NEW_AUTHORITY',
    candidateIdentity: candidate, closureCandidateIdentity: closureCandidate,
    closureSourceStatus: currentClosure ? 'SAME_CANDIDATE_EVALUATION' : 'HISTORICAL_OTHER_CANDIDATE_NOT_CURRENT_PROOF',
    requirements: 176, approvedScopeDenominator: 654, capabilityCount: claims.length,
    sourceReferenceProblems: claims.filter(row => row.effectiveSourceState !== row.registryState).map(row => row.id),
    requirementEvidence: requirements.map(row => {
      const result = evaluated.get(row.id)
      assert.ok(typeof result.disposition === 'string' && result.disposition, `Missing canonical disposition: ${row.id}`)
      return { id: row.id, obligation: row.obligation, canonicalDisposition: result.disposition,
        evidenceStatus: currentClosure ? result.dimensions?.evidenceValidity ?? 'MISSING' : 'HISTORICAL_OTHER_CANDIDATE',
        capabilityRelationships: claims.filter(claim => claim.relatedRequirements.some(link => link.id === row.id)).map(claim => claim.id),
        tests: (result.tests ?? []).map(test => ({ file: test.file, test: test.test, kind: test.kind,
          state: currentClosure ? test.state : 'STALE_OTHER_CANDIDATE', evidence: test.evidence ?? [] })) }
    }),
    requirementCoverageNotAssertedByPathLinks: true, step2Accepted: false, productionEvidenceEstablished: false,
    deploymentAuthorization: 'NOT_GRANTED_BY_THIS_MAP', claims }
}
