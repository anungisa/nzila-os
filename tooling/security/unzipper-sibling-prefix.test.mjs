import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

const require = createRequire(import.meta.url)
// Resolve the dependency actually consumed by ExcelJS, including nested installs.
// The explicit override supports isolated old/new vendor-byte security probes.
const exceljsRequire = createRequire(require.resolve('exceljs/package.json'))
const unzipper = require(process.env.UNZIPPER_TEST_MODULE || exceljsRequire.resolve('unzipper'))

// Stored ZIP: normal.txt plus ../target-sibling/escaped.txt and its backslash variant.
// Every possible extraction destination is within this test's disposable directory.
const archive = Buffer.from('UEsDBBQAAAAAADkckF1hbvfzBwAAAAcAAAAKAAAAbm9ybWFsLnR4dGFsbG93ZWRQSwMEFAAAAAAAORyQXVsM+JIHAAAABwAAAB0AAAAuLi90YXJnZXQtc2libGluZy9lc2NhcGVkLnR4dGVzY2FwZWRQSwMEFAAAAAAAORyQXeuYMeQPAAAADwAAACUAAAAuLlx0YXJnZXQtc2libGluZ1xlc2NhcGVkLXdpbmRvd3MudHh0ZXNjYXBlZC13aW5kb3dzUEsBAhQDFAAAAAAAORyQXWFu9/MHAAAABwAAAAoAAAAAAAAAAAAAAIABAAAAAG5vcm1hbC50eHRQSwECFAMUAAAAAAA5HJBdWwz4kgcAAAAHAAAAHQAAAAAAAAAAAAAAgAEvAAAALi4vdGFyZ2V0LXNpYmxpbmcvZXNjYXBlZC50eHRQSwECFAMUAAAAAAA5HJBd65gx5A8AAAAPAAAAJQAAAAAAAAAAAAAAgAFxAAAALi5cdGFyZ2V0LXNpYmxpbmdcZXNjYXBlZC13aW5kb3dzLnR4dFBLBQYAAAAAAwADANYAAADDAAAAAAA=', 'base64')

test('ExcelJS unzipper extracts ordinary content without sibling-prefix ZIP traversal', { timeout: 10000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nzila-unzipper-security-'))
  try {
    const extraction = unzipper.Extract({ path: join(directory, 'target') })
    const completed = extraction.promise()
    Readable.from([archive]).pipe(extraction)
    await completed
    assert.equal(await readFile(join(directory, 'target', 'normal.txt'), 'utf8'), 'allowed')
    assert.deepEqual(await readdir(directory), ['target'], 'Traversal created a sibling outside the extraction root')
    assert.deepEqual(await readdir(join(directory, 'target')), ['normal.txt'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
