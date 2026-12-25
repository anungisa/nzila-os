#!/usr/bin/env node
/**
 * Record what the pilot gate jobs of this run actually returned.
 *
 * Input: PILOT_GATE_RESULTS, the workflow's `toJSON(needs)`.
 * Every value in the manifest comes from that object or from the run identity.
 * The manifest is written even when a gate failed, so the record exists; the
 * command then exits 1. It never states readiness: that is a separate ruling.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const REQUIRED_GATES = ['contract-tests', 'lint-and-typecheck', 'unit-tests', 'financial-service-health', 'security-scans']
const RESULTS = ['success', 'failure', 'cancelled', 'skipped']

export function buildPilotManifest(needs, identity) {
  const gates = Object.fromEntries(REQUIRED_GATES.map((gate) => {
    const result = needs?.[gate]?.result
    return [gate, RESULTS.includes(result) ? result : 'not-reported']
  }))
  const allPassed = Object.values(gates).every((result) => result === 'success')
  return { version: '0.3', ...identity, status: allPassed ? 'all-gates-succeeded' : 'gates-not-all-successful', gates }
}

function main() {
  const [output] = process.argv.slice(2)
  if (!output) throw new Error('Usage: pilot-evidence-manifest.mjs <manifest.json>')
  const { env } = process
  const manifest = buildPilotManifest(JSON.parse(env.PILOT_GATE_RESULTS ?? '{}'), {
    timestamp: new Date().toISOString(),
    ref: env.GITHUB_REF ?? null,
    commit: env.GITHUB_SHA ?? null,
    runId: env.GITHUB_RUN_ID ?? null,
    runAttempt: env.GITHUB_RUN_ATTEMPT ?? null,
  })
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n')
  console.log(JSON.stringify(manifest))
  if (manifest.status !== 'all-gates-succeeded') process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main()
