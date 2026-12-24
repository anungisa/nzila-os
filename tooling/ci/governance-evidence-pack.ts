#!/usr/bin/env tsx
/**
 * Governance evidence pack: hash the named reports of this run, seal the index,
 * and verify both. There is no fallback. A missing or empty report fails the
 * job, because a seal over an empty list proves nothing.
 *
 * Usage:
 *   tsx tooling/ci/governance-evidence-pack.ts create --input <dir> --output <dir> --require <file> [--require <file>]...
 *   tsx tooling/ci/governance-evidence-pack.ts verify --input <dir> --output <dir> --require <file> [--require <file>]...
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { generateSeal, verifySeal } from '../../packages/os-core/src/evidence/seal'

interface PackArtifact { name: string; sha256: string; sizeBytes: number }
interface Pack { packId: string; source: string; commitSha: string; runId: string; generatedAt: string; artifacts: PackArtifact[] }

function hashReports(input: string, required: readonly string[]): PackArtifact[] {
  if (required.length === 0) throw new Error('Name at least one required report (--require)')
  return [...new Set(required)].map((name) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) throw new Error(`Report name must be a plain file name: ${name}`)
    const file = join(input, name)
    if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`Required report is missing: ${name}`)
    const bytes = readFileSync(file)
    if (bytes.length === 0) throw new Error(`Required report is empty: ${name}`)
    return { name, sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length }
  })
}

export function createPack(input: string, output: string, required: readonly string[], env: NodeJS.ProcessEnv = process.env): Pack {
  const pack: Pack = {
    packId: `govern-ci-${env.GITHUB_RUN_ID ?? 'local'}`,
    source: 'nzila-governance',
    commitSha: env.GITHUB_SHA ?? 'unknown',
    runId: env.GITHUB_RUN_ID ?? 'local',
    generatedAt: new Date().toISOString(),
    artifacts: hashReports(input, required),
  }
  const seal = generateSeal({ ...pack }, { hmacKey: env.EVIDENCE_SEAL_KEY })
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, 'pack.json'), JSON.stringify(pack, null, 2))
  writeFileSync(join(output, 'seal.json'), JSON.stringify(seal, null, 2))
  return pack
}

export function verifyPack(input: string, output: string, required: readonly string[], env: NodeJS.ProcessEnv = process.env): Pack {
  const pack = JSON.parse(readFileSync(join(output, 'pack.json'), 'utf8')) as Pack
  const seal = JSON.parse(readFileSync(join(output, 'seal.json'), 'utf8'))
  const result = verifySeal({ ...pack, seal }, { hmacKey: env.EVIDENCE_SEAL_KEY })
  if (!result.valid) throw new Error(`Seal is invalid: ${result.errors.join('; ')}`)
  const actual = hashReports(input, required)
  if (JSON.stringify(pack.artifacts) !== JSON.stringify(actual)) throw new Error('The sealed index does not match the required reports')
  return pack
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { input: { type: 'string' }, output: { type: 'string' }, require: { type: 'string', multiple: true, default: [] } },
  })
  const [mode] = positionals
  if (!values.input || !values.output || (mode !== 'create' && mode !== 'verify')) {
    throw new Error('Usage: governance-evidence-pack.ts create|verify --input <dir> --output <dir> --require <file>...')
  }
  const pack = (mode === 'create' ? createPack : verifyPack)(values.input, values.output, values.require ?? [])
  for (const artifact of pack.artifacts) console.log(`${artifact.sha256}  ${artifact.name} (${artifact.sizeBytes} bytes)`)
  console.log(`${mode === 'create' ? 'Sealed' : 'Verified'} ${pack.artifacts.length} report(s); ${process.env.EVIDENCE_SEAL_KEY ? 'HMAC signed' : 'unsigned digest only'}.`)
}

if (process.argv[1]?.endsWith('governance-evidence-pack.ts')) main()
