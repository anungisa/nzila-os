'use strict'
// No third-party imports: capacity admission runs before dependency setup.
const assert = require('node:assert/strict')
const { lstatSync, realpathSync } = require('node:fs')
const path = require('node:path')
function requirePrivateQualificationEnvironment(env, internal = false) {
  for (const key of Object.keys(env)) if (/^(PW_|PWTEST_|PLAYWRIGHT_)/.test(key) &&
    !['PLAYWRIGHT_BASE_URL', 'PLAYWRIGHT_TEST_AUTH', ...(internal && env.PLAYWRIGHT_TEST === '1' ? ['PLAYWRIGHT_TEST'] : [])].includes(key))
    assert.ok(!env[key], 'PRIVATE_PHASE_PLAYWRIGHT_ENV_OVERRIDE_REFUSED')
  assert.ok(!env.PLAYWRIGHT_TEST_AUTH || env.PLAYWRIGHT_TEST_AUTH === 'false', 'PRIVATE_PHASE_AUTH_BYPASS_REFUSED')
  for (const key of ['NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'NODE_REDIRECT_WARNINGS', 'DEBUG', 'PWDEBUG', 'PLAYWRIGHT_FORCE_TTY',
    'NODE_INSPECT_RESUME_ON_START', 'NODE_V8_COVERAGE', 'PLAYWRIGHT_JSON_OUTPUT_NAME', 'PLAYWRIGHT_JSON_OUTPUT_FILE',
    'PLAYWRIGHT_HTML_OUTPUT_DIR', 'PLAYWRIGHT_JUNIT_OUTPUT_NAME', 'ESBUILD_BINARY_PATH'])
    assert.ok(!env[key], 'PRIVATE_PHASE_DIAGNOSTIC_OVERRIDE_REFUSED')
  assert.ok(!env.NODE_OPTIONS || /^\s*--max-old-space-size=\d+\s*$/.test(env.NODE_OPTIONS), 'PRIVATE_PHASE_NODE_HOOK_REFUSED')
  if (env.TSX_TSCONFIG_PATH) {
    const expected = path.resolve(__dirname, '../../../apps/union-eyes/tsconfig.json')
    assert.ok(path.resolve(env.TSX_TSCONFIG_PATH) === expected, 'PRIVATE_PHASE_UNBOUND_TYPESCRIPT_CONFIG_REFUSED')
    const stat = lstatSync(expected)
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && realpathSync(expected) === expected, 'PRIVATE_PHASE_SOURCE_TYPESCRIPT_CONFIG_REQUIRED')
  }
}
module.exports = { requirePrivateQualificationEnvironment }
