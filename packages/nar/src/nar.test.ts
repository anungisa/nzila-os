import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildNarExportPack,
  canonicalStringify,
  createNarRecord,
  verifyNarRecord,
} from './index'
import type { DecisionRecord } from '@nzila/decision-core'
import { getSecret } from '@nzila/os-core/secrets'
import { getNarSigningSecret } from './secret'

vi.mock('@nzila/os-core/secrets', () => ({ getSecret: vi.fn() }))

function makeDecision(partial?: Partial<DecisionRecord>): DecisionRecord {
  return {
    id: partial?.id ?? randomUUID(),
    organizationId: partial?.organizationId ?? randomUUID(),
    domain: partial?.domain ?? 'platform',
    resourceType: partial?.resourceType ?? 'workflow',
    resourceId: partial?.resourceId ?? randomUUID(),
    actor: partial?.actor ?? { id: 'actor-1', type: 'user', authorityScope: ['workflow:execute'] },
    input: partial?.input ?? { requestId: 'req-1', nested: { a: 1, b: 2 } },
    policy: partial?.policy ?? { id: 'platform.workflow.authorization', version: '1.0.0', domain: 'platform' },
    outcome: partial?.outcome ?? { status: 'approved' },
    createdAt: partial?.createdAt ?? new Date().toISOString(),
  }
}

describe('nar record', () => {
  it('produces canonical JSON with stable key ordering', () => {
    const first = canonicalStringify({ b: 2, a: 1, nested: { y: 2, x: 1 } })
    const second = canonicalStringify({ nested: { x: 1, y: 2 }, a: 1, b: 2 })
    expect(first).toBe(second)
  })

  describe('configured NAR verification keys', () => {
    const historicalKey = 'dd7fbed8882c4bcaa4c5988bb8ca6a62'
    const historicalSecret = 'nar-historical-fixture'

    afterEach(() => {
      vi.unstubAllEnvs()
      vi.mocked(getSecret).mockReset()
    })

    async function historicalRecord() {
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('KEY_VAULT_URI', 'https://nar-unit.invalid')
      vi.stubEnv('NAR_SIGNING_KEY_ID', 'active-fixture')
      vi.stubEnv('NAR_SIGNING_SECRET', 'nar-active-fixture')
      return createNarRecord({
        decision: makeDecision(),
        decisionType: 'platform.workflow.executed',
        actionType: 'workflow:execute',
        isGenesis: true,
        keyId: historicalKey,
        secret: historicalSecret,
      })
    }

    it.each([undefined, 'ffa11d8e78304a448ccfa453b0366f4a'])(
      'does not use a resolver value whose version is %s',
      async (version) => {
        const record = await historicalRecord()
        vi.mocked(getSecret).mockResolvedValue({ value: historicalSecret, version })
        await expect(verifyNarRecord(record)).resolves.toMatchObject({
          valid: false, keyStatus: 'unavailable', signatureValid: false,
        })
        expect(getSecret).toHaveBeenCalledExactlyOnceWith('nar-signing-secret', { version: historicalKey })
      },
    )

    it('still validates the signature when the provider finds an exact version', async () => {
      const record = await historicalRecord()
      vi.mocked(getSecret).mockResolvedValue({ value: historicalSecret, version: historicalKey })
      await expect(verifyNarRecord(record)).resolves.toMatchObject({
        valid: true, keyStatus: 'historical_key', signatureValid: true,
      })
      await expect(verifyNarRecord({ ...record, seal: { ...record.seal, signature: '0'.repeat(64) } })).resolves.toMatchObject({
        valid: false, keyStatus: 'historical_key', errors: ['NAR signature mismatch'],
      })
    })

    it('does not propagate provider diagnostics when the key lookup fails', async () => {
      const record = await historicalRecord()
      vi.mocked(getSecret).mockRejectedValue(new Error('private provider diagnostics'))
      await expect(verifyNarRecord(record)).resolves.toMatchObject({
        valid: false, keyStatus: 'unavailable', errors: ['NAR signing key unavailable'],
      })
    })

    it('pins configured provider-version signing to its exact credential', async () => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('KEY_VAULT_URI', 'https://nar-unit.invalid')
      vi.stubEnv('NAR_SIGNING_KEY_ID', historicalKey)
      vi.stubEnv('NAR_SIGNING_SECRET', undefined)
      vi.mocked(getSecret).mockResolvedValue({ value: historicalSecret, version: historicalKey })
      await expect(getNarSigningSecret()).resolves.toBe(historicalSecret)
      expect(getSecret).toHaveBeenCalledExactlyOnceWith('nar-signing-secret', { version: historicalKey })
    })
  })

  it('detects tampering via hash mismatch', async () => {
    const record = await createNarRecord({
      decision: makeDecision(),
      decisionType: 'platform.workflow.executed',
      actionType: 'workflow.execute',
      isGenesis: true,
      secret: 'unit-secret',
      keyId: 'unit',
    })

    const tampered = {
      ...record,
      payload: {
        ...record.payload,
        resourceId: 'tampered',
      },
    }

    const verification = await verifyNarRecord(tampered, 'unit-secret')
    expect(verification.valid).toBe(false)
    expect(verification.errors).toContain('NAR hash mismatch')
  })

  it('validates signatures and previous-hash linkage values', async () => {
    const first = await createNarRecord({
      decision: makeDecision({ id: 'decision-1' }),
      decisionType: 'platform.workflow.executed',
      actionType: 'workflow.execute',
      isGenesis: true,
      secret: 'unit-secret',
      keyId: 'unit',
    })

    const second = await createNarRecord({
      decision: makeDecision({ id: 'decision-2', organizationId: first.organizationId }),
      decisionType: 'platform.workflow.executed',
      actionType: 'workflow.execute',
      previousHash: first.seal.hash,
      secret: 'unit-secret',
      keyId: 'unit',
    })

    expect(second.seal.previousHash).toBe(first.seal.hash)
    const verification = await verifyNarRecord(second, 'unit-secret')
    expect(verification.valid).toBe(true)
  })

  it('builds deterministic export pack hash for identical records', async () => {
    const decision = makeDecision({ id: 'decision-pack', organizationId: 'org-pack' })
    const one = await createNarRecord({
      decision,
      decisionType: 'platform.workflow.executed',
      actionType: 'workflow.execute',
      isGenesis: true,
      secret: 'unit-secret',
      keyId: 'unit',
    })

    const two = await createNarRecord({
      decision: { ...decision, id: 'decision-pack-2' },
      decisionType: 'platform.workflow.executed',
      actionType: 'workflow.execute',
      previousHash: one.seal.hash,
      secret: 'unit-secret',
      keyId: 'unit',
    })

    const packA = await buildNarExportPack([one, two], 'org-pack', {
      signingSecret: 'unit-secret',
      generatedAt: '2026-01-01T00:00:00.000Z',
    })
    const packB = await buildNarExportPack([one, two], 'org-pack', {
      signingSecret: 'unit-secret',
      generatedAt: '2026-01-01T00:00:00.000Z',
    })

    expect(packA.verification.checksum).toBe(packB.verification.checksum)
    expect(packA.chainProof.totalRecords).toBe(2)
    expect(packA.chainProof.rootHash).toBe(two.seal.hash)
  })

  it('fails record creation when previousHash is omitted for non-genesis records', async () => {
    await expect(
      createNarRecord({
        decision: makeDecision(),
        decisionType: 'platform.workflow.executed',
        actionType: 'workflow.execute',
        secret: 'unit-secret',
        keyId: 'unit',
      }),
    ).rejects.toThrow('previousHash is required')
  })
})
