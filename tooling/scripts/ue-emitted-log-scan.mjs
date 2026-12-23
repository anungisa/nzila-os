#!/usr/bin/env node
/**
 * SEC-06: reads the log a served Union Eyes runtime really wrote and refuses it if any pattern below reached it. It
 * cannot recognize a person's name or free text, so a pass is not proof that no personal data was written; the loggers'
 * own redaction carries that. It reports the rule and line number only: a finding must not repeat what it found.
 *
 *   node tooling/scripts/ue-emitted-log-scan.mjs <app.log> [...]
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const RULES = Object.freeze({
  'statement-values': /(?:^|\\n|\s)params: (?!\[REDACTED\])\S/,
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/,
  'signed-token': /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  'bearer-credential': /\bbearer\s+(?!\[)[A-Za-z0-9._~+/-]{12,}/i,
  'connection-credential': /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']+:(?!\*+@|\[)[^\s/@"']+@/i,
  'named-secret': /["']?\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|session[_-]?token|authorization|cookie)["']?\s*[:=]\s*["']?(?!\[?REDACTED|\*{3}|null|undefined|true|false|["'\s,}])[^\s"',}]{6,}/i,
  'private-key': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  telephone: /(?<![\w.-])(?:\+1[ .-]?)?\(?[2-9]\d{2}\)?[ .-][2-9]\d{2}[ .-]\d{4}(?![\w-])/,
  'social-insurance-number': /(?<![\w.-])\d{3}[ -]\d{3}[ -]\d{3}(?![\w-])/,
})

export function scanEmittedLog(text) {
  const lines = text.split('\n')
  const findings = lines.flatMap((line, index) =>
    Object.entries(RULES).filter(([, pattern]) => pattern.test(line)).map(([rule]) => ({ rule, line: index + 1 })))
  const written = lines.filter(line => line.trim()).length
  return { lines: written, findings, passed: written > 0 && findings.length === 0 }
}

function main(files) {
  if (files.length === 0) throw new Error('UE_EMITTED_LOG_REQUIRED')
  let passed = true
  for (const file of files) {
    const bytes = readFileSync(file)
    const result = scanEmittedLog(bytes.toString('utf8'))
    passed &&= result.passed
    const counts = Object.fromEntries(Object.keys(RULES).map(rule => [rule, result.findings.filter(row => row.rule === rule).length]))
    console.log(JSON.stringify({ sha256: createHash('sha256').update(bytes).digest('hex'), ...result, findings: result.findings.slice(0, 50), counts }))
  }
  if (!passed) process.exitCode = 1
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
