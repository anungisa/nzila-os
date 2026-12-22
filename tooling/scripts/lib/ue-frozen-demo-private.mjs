/** The manual recipe uses the existing bounded private child boundary. No raw output is returned. */
import assert from 'node:assert/strict'
import {lstatSync, realpathSync, mkdtempSync, chmodSync, readFileSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {requirePrivateQualificationEnvironment} from './ue-private-qualification-environment.cjs'

export function assertFrozenDemoPrivateDirectory(directory) {
  assert.ok(typeof directory === 'string' && path.isAbsolute(directory), 'UE_FROZEN_DEMO_PRIVATE_DIRECTORY_REQUIRED')
  const stat = lstatSync(directory)
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === process.getuid()
    && (stat.mode & 0o077) === 0 && realpathSync(directory) === directory, 'UE_FROZEN_DEMO_PRIVATE_DIRECTORY_REQUIRED')
}

export async function captureFrozenDemoCommand({args, cwd, environment, directory, timeoutMs = 45 * 60_000}) {
  requirePrivateQualificationEnvironment(process.env)
  requirePrivateQualificationEnvironment(environment)
  assertFrozenDemoPrivateDirectory(directory)
  assert.ok(Array.isArray(args) && args.length > 0 && args.every(value => typeof value === 'string'))
  const childDirectory = mkdtempSync(path.join(directory, 'command-'))
  chmodSync(childDirectory, 0o700)
  const {capturePrivateC01Child} = await import('./ue-c01-private-run.mjs')
  const result = await capturePrivateC01Child({command: process.execPath,
    args: ['--require', path.join(path.dirname(fileURLToPath(import.meta.url)), 'ue-private-qualification-preload.cjs'), ...args],
    cwd, env: environment, directory: childDirectory, timeoutMs})
  const valid = result.code === 0 && !result.signal && !result.bounded && !result.timedOut && !result.ioFailed
    && !result.spawnFailed && result.reaped && !result.cleanupUnverified
  writeFileSync(path.join(childDirectory, 'execution.json'), JSON.stringify({schema: 'UE_FROZEN_DEMO_PRIVATE_CHILD/1',
    status: valid ? 'passed' : 'failed', result, rawDiagnosticsPrivate: true}) + '\n', {flag: 'wx', mode: 0o600})
  assert.ok(valid, 'UE_FROZEN_DEMO_PRIVATE_CHILD_FAILED')
  return {directory: childDirectory, diagnosticsSha256: result.logSha256, diagnosticsBytes: result.bytes}
}

export function readFrozenDemoPrivateJson(file) {
  try {
    const stat = lstatSync(file)
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0
      && stat.size > 0 && stat.size <= 32 * 1024 * 1024 && realpathSync(file) === file)
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch { throw Error('UE_FROZEN_DEMO_PRIVATE_JSON_REQUIRED') }
}
