/** Inspect exact child bytes before masking or persistence. Only counts and
 * stream digests leave this closure; split writes retain a bounded tail. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export function nextRawOutputInspector(credentials: readonly string[], confidentialValues: readonly string[]) {
  const unique = (values: readonly string[]) => [...new Set(values.filter(Boolean))]
  const groups = { credentials: unique(credentials), confidentialPayloads: unique(confidentialValues) }
  assert.ok(groups.credentials.length > 0 && groups.confidentialPayloads.length >= 2, 'Actual fixture credential and confidential payload markers required')
  const patterns = Object.entries(groups).flatMap(([kind, values]) => values.map(value => ({ kind: kind as keyof typeof groups, bytes: Buffer.from(value) })))
  let tailBytes = Math.max(...patterns.map(pattern => pattern.bytes.length)) - 1
  const history: {channel: 'stdout' | 'stderr'; bytes: Buffer}[] = []
  let historyBytes = 0, overflow = false
  const dynamicValues = new Set<string>()
  const channels = { stdout: { digest: createHash('sha256'), bytes: 0, chunks: 0, tail: Buffer.alloc(0) },
    stderr: { digest: createHash('sha256'), bytes: 0, chunks: 0, tail: Buffer.alloc(0) } }
  const merged = { digest: createHash('sha256'), bytes: 0, chunks: 0, tail: Buffer.alloc(0) }
  const matches = { credentials: 0, confidentialPayloads: 0 }
  const detected = new Set<number>()
  const inspect = (state: typeof merged, chunk: Buffer) => {
      state.digest.update(chunk); state.bytes += chunk.length; state.chunks++
      const combined = Buffer.concat([state.tail, chunk]), oldTailLength = state.tail.length
      for (const [index, pattern] of patterns.entries()) {
        if (detected.has(index)) continue
        let start = 0
        for (;;) {
          const at = combined.indexOf(pattern.bytes, start)
          if (at < 0) break
          if (at + pattern.bytes.length > oldTailLength) { matches[pattern.kind]++; detected.add(index); break }
          start = at + 1
        }
      }
      state.tail = Buffer.from(combined.subarray(Math.max(0, combined.length - tailBytes)))
  }
  const registerCredential = (value: string) => {
    assert.ok(typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 16384, 'Bounded actual issued credential required')
    if (groups.credentials.includes(value)) return
    groups.credentials.push(value); dynamicValues.add(value)
    patterns.push({ kind: 'credentials', bytes: Buffer.from(value) })
    tailBytes = Math.max(tailBytes, Buffer.byteLength(value) - 1)
    // A response may issue the credential after its server log was emitted.
    // Re-scan every original in-memory byte, preserving original stream digests.
    const reinspection = nextRawOutputInspector([value], confidentialValues)
    for (const chunk of history) reinspection.observe(chunk.channel, chunk.bytes)
    if (reinspection.evidence().matches.credentials) { matches.credentials++; detected.add(patterns.length - 1) }
    for (const [channel, state] of Object.entries(channels)) {
      const bytes = Buffer.concat(history.filter(chunk => chunk.channel === channel).map(chunk => chunk.bytes))
      state.tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - tailBytes)))
    }
    const bytes = Buffer.concat(history.map(chunk => chunk.bytes)); merged.tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - tailBytes)))
  }
  return {
    registerCredential,
    observe: (channel: keyof typeof channels, chunk: Buffer) => {
      const state = channels[channel]
      assert.ok(state && Buffer.isBuffer(chunk))
      historyBytes += chunk.length
      if (historyBytes <= 64 * 1024 * 1024) history.push({ channel, bytes: Buffer.from(chunk) })
      else overflow = true
      inspect(state, chunk)
      // The persisted progress view merges both pipes in event arrival order;
      // it must also be inspected when a value spans different pipes.
      inspect(merged, chunk)
    },
    hasMatches: () => overflow || matches.credentials > 0 || matches.confidentialPayloads > 0,
    evidence: () => ({ dynamicCredentialValues: dynamicValues.size, allHistoricalBytesRetained: !overflow, overflow, configuredValues: { credentials: groups.credentials.length, confidentialPayloads: groups.confidentialPayloads.length },
      matchCountMeaning: 'DISTINCT_CONFIGURED_VALUES_IN_RAW_PIPES_OR_MERGED_ARRIVAL_ORDER', matches: { ...matches },
      mergedArrivalOrder: { bytes: merged.bytes, chunks: merged.chunks, sha256: merged.digest.copy().digest('hex') },
      channels: Object.entries(channels).map(([channel, state]) => ({ channel, bytes: state.bytes,
        chunks: state.chunks, sha256: state.digest.copy().digest('hex') })) }),
  }
}
