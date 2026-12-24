#!/usr/bin/env node
/**
 * Decide a Trivy filesystem scan from its JSON report.
 *
 * Trivy exits 0 when it finds nothing to scan, so an exit code alone cannot
 * tell "no vulnerability" from "no input". This check fails when the named
 * target is missing, when it lists no packages, and when any vulnerability of
 * the blocking severities remains.
 *
 * Usage: node tooling/security/assert-trivy-scan.mjs <report.json> --target pnpm-lock.yaml [--severity CRITICAL]
 * The scan must run with TRIVY_LIST_ALL_PKGS=true, format json and exit-code 0.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export function assessTrivyReport(report, { target, severities }) {
  if (!target || !severities?.length) throw new Error('A target and at least one blocking severity are required')
  const results = Array.isArray(report?.Results) ? report.Results : []
  const problems = []
  const scanned = results.map((result) => ({ target: result.Target, packages: result.Packages?.length ?? 0 }))
  const named = scanned.find((result) => result.target === target)
  if (!named) problems.push(`${target} was not scanned (targets seen: ${scanned.map((item) => item.target).join(', ') || 'none'})`)
  else if (named.packages === 0) problems.push(`${target} was scanned but lists no packages`)
  const blocking = results.flatMap((result) => (result.Vulnerabilities ?? [])
    .filter((item) => severities.includes(item.Severity))
    .map((item) => `${item.Severity} ${item.VulnerabilityID} ${item.PkgName}@${item.InstalledVersion} in ${result.Target}`))
  problems.push(...blocking)
  return { ok: problems.length === 0, scanned, problems }
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { target: { type: 'string' }, severity: { type: 'string', default: 'CRITICAL' } },
  })
  if (positionals.length !== 1) throw new Error('Usage: assert-trivy-scan.mjs <report.json> --target <name> [--severity CRITICAL,HIGH]')
  const report = JSON.parse(fs.readFileSync(positionals[0], 'utf8'))
  const outcome = assessTrivyReport(report, { target: values.target, severities: values.severity.split(',') })
  for (const item of outcome.scanned) console.log(`scanned ${item.target}: ${item.packages} package(s)`)
  if (outcome.ok) return console.log(`No ${values.severity} vulnerability in ${outcome.scanned.length} scanned target(s).`)
  for (const problem of outcome.problems) console.error(`::error::${problem}`)
  process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main()
