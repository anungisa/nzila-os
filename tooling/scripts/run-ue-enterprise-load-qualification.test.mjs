import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import { assertEmptyProcessGroup, processCleanupRefusal } from './run-ue-enterprise-load-qualification.mjs'

// The programme runs on Linux only and reads /proc, where process 1 always exists.
const linux = { skip: process.platform !== 'linux' && 'reads /proc' }

test('an ended process group is found empty, so that the next profile is attempted', linux, async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
  await once(child, 'spawn')
  const ended = once(child, 'exit')
  try {
    assert.throws(() => assertEmptyProcessGroup(child.pid), /OWNED_GROUP_MEMBER_STILL_LIVE_DATABASE_PRESERVED/)
    const { code, members } = processCleanupRefusal(Object.assign(Error('refused'), { code: 'ERR_ASSERTION' }), child.pid)
    assert.equal(code, 'ERR_ASSERTION')
    assert.equal(members.length, 1)
  } finally { process.kill(-child.pid, 'SIGKILL') }
  await ended
  assertEmptyProcessGroup(child.pid)
  assert.deepEqual(processCleanupRefusal(Error('refused'), child.pid).members, [])
})

test('a group that could only be the machine itself is refused', () => {
  for (const pid of [1, 0, -1, 1.5, undefined]) assert.throws(() => assertEmptyProcessGroup(pid))
})
