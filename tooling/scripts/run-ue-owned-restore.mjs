/** CI orchestration of the actual owned-local drill. A generated purpose key
 * signs measured local execution only; it is never institutional/provider authority. */
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertPrivateRestoreParent } from './lib/ue-private-restore-paths.mjs'
import { requirePrivateQualificationEnvironment } from './lib/ue-private-qualification-environment.cjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
export const restorePublicArtifacts = Object.freeze(['executed-restore.signed.json', 'operator-public.pem',
  'admission-before.json', 'admission-after.json', 'restore-process-receipt.json', 'failure.json'])

export async function runOwnedRestoreCI(argv, env = process.env) {
  requirePrivateQualificationEnvironment(process.env)
  requirePrivateQualificationEnvironment(env)
  assert.ok(argv.length === 2 && argv[0] === '--artifact-dir', 'Use --artifact-dir <owned metadata directory>')
  const artifactDir = path.resolve(argv[1])
  assert.ok(['artifacts/ue-native-pg/restore', 'artifacts/ue-v2-next-ci/restore', 'artifacts/ue-http-runtime/restore'].some(relative => path.join(root, relative) === artifactDir))
  assert.ok(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === 'anungisa/nzila-os'
    && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Linux', 'Actual owned anungisa CI context required')
  assert.match(env.GITHUB_ACTOR ?? '', /^[A-Za-z0-9][A-Za-z0-9_.@+-]{0,127}$/)
  assert.ok(path.isAbsolute(env.RUNNER_TEMP ?? '') && !path.resolve(env.RUNNER_TEMP).startsWith(root)
    && !/[\r\n]/.test(env.RUNNER_TEMP), 'Private runner temporary parent required')
  assertPrivateRestoreParent(env.RUNNER_TEMP, root)
  const owner = lstatSync(path.join(root, '.ue-runtime/runtime-owner.txt'))
  assert.ok(owner.isFile() && !owner.isSymbolicLink() && !(owner.mode & 0o077), 'Actual owned constructor state required')
  const templateUrl = env.UE_NATIVE_TEMPLATE_URL ?? (await import('./ue-runtime-up.mjs')).canonicalOperatorDatabaseUrl()
  const target = new URL(templateUrl)
  assert.ok(target.protocol === 'postgresql:' && target.hostname === '127.0.0.1' && target.username === 'uev2admin'
    && target.pathname === '/ue_v2_clean_runtime' && target.password && Number(target.port) > 1024)
  const scratch = mkdtempSync(path.join(env.RUNNER_TEMP, 'ue-owned-restore-'))
  const keyFile = path.join(scratch, 'operator-private.pem'), output = path.join(scratch, 'drill')
  const keyId = 'ue-owned-' + randomUUID(), { privateKey } = generateKeyPairSync('ed25519')
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  const child = spawnSync(process.execPath, ['--import', 'tsx', path.join(root, 'apps/union-eyes/scripts/dr/owned-restore-drill.ts'),
    '--out', output, '--operator-key-file', keyFile, '--key-id', keyId, '--operator', env.GITHUB_ACTOR], {
    cwd: root, stdio: 'inherit', env: { ...env, UE_ENVIRONMENT: 'qualification', UE_NATIVE_TEMPLATE_URL: templateUrl,
      TSX_TSCONFIG_PATH: path.join(root, 'apps/union-eyes/tsconfig.json') },
  })
  assert.ok(!existsSync(artifactDir), 'Preserve prior restore metadata')
  mkdirSync(artifactDir, { recursive: true, mode: 0o700 })
  for (const file of restorePublicArtifacts) {
    const source = path.join(output, file)
    if (!existsSync(source)) continue
    assert.ok(lstatSync(source).isFile() && !lstatSync(source).isSymbolicLink())
    copyFileSync(source, path.join(artifactDir, file))
  }
  assert.ok(child.status === 0 && child.signal === null && !child.error, 'Actual owned restore drill did not qualify; private failure artifacts retained')
  const receipt = path.join(output, 'executed-restore.signed.json'), publicKey = path.join(output, 'operator-public.pem')
  assert.ok(existsSync(receipt) && existsSync(publicKey), 'Actual signed success and public key required')
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, [
    'receipt_file=' + receipt, 'public_key_file=' + publicKey, 'key_id=' + keyId, 'operator=' + env.GITHUB_ACTOR,
  ].join('\n') + '\n')
  return { qualification: 'ACTUAL_OWNED_LOCAL_RESTORE_ONLY', metadataDirectory: artifactDir, privateArchiveUploaded: false,
    privateKeyUploaded: false, providerOrInstitutionalAttestation: false }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runOwnedRestoreCI(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(() => {
    console.error('OWNED_RESTORE_CI_REFUSED_OR_INCOMPLETE; private archive and signing key remain unuploaded')
    process.exitCode = 1
  })
}
