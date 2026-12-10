import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { storageHealth } from './development-storage-health.mjs'

const GiB = 1024 ** 3
function fixture(bytesByDevice) {
  const measuredPaths = []
  return {
    realpathSync: path => path,
    statSync: path => ({ dev: path.includes('container') ? 2 : 1 }),
    statfsSync: path => {
      measuredPaths.push(path)
      return { bavail: bytesByDevice[path.includes('container') ? 2 : 1], bsize: 1 }
    },
    measuredPaths,
  }
}

describe('development storage preflight', () => {
  it('checks every working filesystem and deduplicates paths sharing one allocation', () => {
    const deps = fixture({ 1: 51 * GiB, 2: 8 * GiB - 1 })
    const measured = storageHealth(['/checkout', '/scratch', '/container'], 'native-minimum', 0, deps)
    assert.deepEqual(measured, { workload: 'native-minimum', admitsWorkload: false, cleanupExecuted: false, requiredFreeBytes: 8 * GiB,
      volumes: [
        { paths: ['/checkout', '/scratch'], freeBytes: 51 * GiB, status: 'NORMAL', admitsWorkload: true },
        { paths: ['/container'], freeBytes: 8 * GiB - 1, status: 'QUALIFICATION_INADMISSIBLE', admitsWorkload: false },
      ] })
    assert.deepEqual(deps.measuredPaths, ['/checkout', '/container'])
  })

  it('preserves the minimum and refuses to treat capacity admission as full execution readiness', () => {
    const deps = fixture({ 1: 8 * GiB })
    for (const [profile, requested, admitted, effective] of [
      ['native-minimum', 1, true, 8], ['full-qualification', 1, false, 20], ['native-minimum', 30, false, 30],
    ]) {
      const result = storageHealth(['/checkout'], profile, requested, deps)
      assert.equal(result.admitsWorkload, admitted)
      assert.equal(result.requiredFreeBytes, effective * GiB)
    }
  })

  it('refuses unknown workload profiles and failed filesystem evidence', () => {
    assert.throws(() => storageHealth(['/checkout'], 'toString', 0, fixture({ 1: 12 * GiB })), /Unknown storage workload/)
    assert.throws(() => storageHealth(['/checkout'], 'development', 0, fixture({ 1: NaN })), /Filesystem capacity unavailable/)
  })
})
