/** Admission ordering only, not genuine producer/native/worker qualification.
 * The Git executable always refuses, so even a regressed gate cannot connect to
 * a database, start a service or fabricate a retained producer in these cases.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'

const app = fileURLToPath(new URL('../../../', import.meta.url))
const command = path.join(app, 'e2e/proof-recovery-enabled/materialize-producers.mts')
const directories: string[] = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true }) })

function attempt(environment: Record<string, string>, options: { execute?: boolean; candidate?: string } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'ue-retained-admission-')); directories.push(directory)
  const marker = path.join(directory, 'git-called'), output = path.join(directory, 'output')
  writeFileSync(path.join(directory, 'git'), '#!/bin/sh\nprintf "source-admission-positive-control" > "$UE_OWNED_TEST_GIT_MARKER"\nexit 19\n', { mode: 0o700 })
  const result = spawnSync(process.execPath, ['--import', 'tsx', command, '--candidate', options.candidate ?? 'a'.repeat(40), '--out', output,
    ...(options.execute === false ? [] : ['--execute'])], { cwd: app, encoding: 'utf8', timeout: 20_000,
    env: { PATH: directory + path.delimiter + (process.env.PATH ?? ''), TSX_TSCONFIG_PATH: path.join(app, 'tsconfig.json'),
      UE_OWNED_TEST_GIT_MARKER: marker, QA_TEST_ENV: 'true', UE_ENVIRONMENT: 'local', UE_CANONICAL_BOOTSTRAP_V2: '1', ...environment } })
  expect(result.error).toBeUndefined()
  expect(result.status).not.toBe(0)
  expect(existsSync(output)).toBe(false)
  return { called: existsSync(marker), marker: existsSync(marker) ? readFileSync(marker, 'utf8') : '' }
}

it('reaches deliberately refusing source admission under the explicit local QA positive control', () => {
  expect(attempt({})).toEqual({ called: true, marker: 'source-admission-positive-control' })
})
it.each([{ QA_TEST_ENV: 'false' }, { UE_ENVIRONMENT: 'production' }, { UE_CANONICAL_BOOTSTRAP_V2: '0' }])('refuses invalid owned qualification scope before even Git or effectful construction: %j', value => {
  expect(attempt(value).called).toBe(false)
})
it('requires explicit execute before source, database or service admission', () => { expect(attempt({}, { execute: false }).called).toBe(false) })
it('requires an exact candidate SHA before source, database or service admission', () => { expect(attempt({}, { candidate: 'moving-branch' }).called).toBe(false) })
