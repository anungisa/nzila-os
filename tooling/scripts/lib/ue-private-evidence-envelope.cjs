/* eslint-disable @typescript-eslint/no-require-imports -- shared with the synchronous private Playwright boundary. */
/** Encryption-only reuse of qualify-ue-v2-real-entra.cjs's established envelope.
 * No key generation, private-key loading, provider call or automatic qualification. */
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const {requirePrivateQualificationEnvironment} = require('./ue-private-qualification-environment.cjs')
const ALGORITHM = 'RSA-OAEP-SHA256+A256GCM'
const MAX_PLAINTEXT_BYTES = 16 * 1024 * 1024
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const RECIPIENT_PATH = 'tooling/fixtures/union-eyes/step2-evidence-recipient.json'
const RECIPIENT_PROVENANCE_PATH = 'tooling/fixtures/union-eyes/step2-evidence-recipient.provenance.json'
const SOURCE_PLAN_PATH = 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'
const PURPOSE = 'UNION_EYES_STEP2_SYNTHETIC_QUALIFICATION'
// Independently recovered by authenticated read-only anungisa API observation,
// 2026-12-22; this is the existing Dec7 staging evidence key, not a new recipient.
const EXISTING_RECIPIENT_SPKI = '7965afbbce6041bea0bf3eb270513db21c2cf70da9af0fcee9816da9d62cee23'
const EXISTING_CONFIG_RESPONSE_SHA256 = '70042155aff15b0e16fc6115c23f0ba2ebdebbcfc2bbacec43bf413967ec0bca'

function readSourceBytes(root, relative, maximum) {
  assert.ok(typeof relative === 'string' && relative.length < 1024 && !relative.includes('\\') &&
    !path.isAbsolute(relative) && !relative.split('/').some(part => !part || part === '.' || part === '..'),
  'PRIVATE_EVIDENCE_SOURCE_PATH_REQUIRED')
  const file = path.join(root, relative)
  assert.equal(fs.realpathSync(file), file, 'PRIVATE_EVIDENCE_SOURCE_SYMLINK_REFUSED')
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const stat = fs.fstatSync(fd)
    assert.ok(stat.isFile() && stat.size > 0 && stat.size <= maximum, 'PRIVATE_EVIDENCE_SOURCE_BOUND_REQUIRED')
    return fs.readFileSync(fd)
  } finally { fs.closeSync(fd) }
}

/** This input is deliberately absent until genuine existing recipient custody
 * is reviewed/adopted. Source construction/collection never calls this function.
 * Neither matching environment values nor a fresh local key can authorize it. */
function readReviewedEvidenceRecipient(root, candidateSha) {
  requirePrivateQualificationEnvironment(process.env)
  try {
    root = fs.realpathSync(root)
    assert.match(candidateSha, /^[a-f0-9]{40}$/)
    const git = (...args) => execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    assert.equal(git('rev-parse', 'HEAD').toString().trim(), candidateSha)
    const bytes = readSourceBytes(root, RECIPIENT_PATH, 32768), record = JSON.parse(bytes)
    assert.ok(bytes.equals(git('show', candidateSha + ':' + RECIPIENT_PATH)))
    assert.equal(record.schema, 'UE_REVIEWED_EVIDENCE_RECIPIENT/1')
    assert.equal(record.purpose, PURPOSE)
    assert.equal(record.state, 'ACTIVE')
    assert.match(record.keyId, /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/)
    assert.equal(record.existingConfigurationReference, 'vars.UE_V2_STAGING_EVIDENCE_PUBLIC_KEY_B64')
    assert.equal(record.spkiSha256, EXISTING_RECIPIENT_SPKI)
    assert.equal(record.provenance?.path, RECIPIENT_PROVENANCE_PATH)
    const checked = inspectEvidenceRecipient(record.publicKeyPem, record.spkiSha256)
    const provenance = readSourceBytes(root, record.provenance?.path, 65536)
    assert.equal(sha(provenance), record.provenance.sha256)
    assert.ok(provenance.equals(git('show', candidateSha + ':' + record.provenance.path)))
    const adoption = JSON.parse(provenance)
    assert.equal(adoption.schema, 'UE_REVIEWED_EVIDENCE_RECIPIENT_PROVENANCE/1')
    assert.equal(adoption.purpose, PURPOSE)
    assert.equal(adoption.state, 'ACTIVE')
    assert.equal(adoption.existingConfigurationReference, record.existingConfigurationReference)
    assert.equal(adoption.keyId, record.keyId)
    assert.equal(adoption.spkiSha256, checked.spkiSha256)
    for (const field of ['authorizedRecipient', 'approvedBy', 'approvalReference', 'existingCustodyEvidenceReference'])
      assert.ok(typeof adoption[field] === 'string' && adoption[field].trim().length > 0 && adoption[field].length <= 2048)
    assert.equal(adoption.independentRecipientOwnership, 'NOT_ATTESTED')
    assert.equal(adoption.independentDecryptReadback, 'UNVERIFIED')
    assert.equal(adoption.repository, 'anungisa/nzila-os')
    assert.equal(adoption.environment, 'ue-staging')
    assert.equal(adoption.variable, 'UE_V2_STAGING_EVIDENCE_PUBLIC_KEY_B64')
    assert.equal(adoption.authenticatedReadLogin, 'anungisa')
    assert.equal(adoption.apiResponseSha256, EXISTING_CONFIG_RESPONSE_SHA256)
    assert.equal(adoption.publicPemSha256, sha(Buffer.from(record.publicKeyPem)))
    assert.equal(adoption.approvedBy, 'Codex convergence owner executing founder Step2 mandate')
    for (const field of ['privateKeyRead', 'configurationModified', 'protectedWorkflowExecuted', 'productionActivation']) assert.equal(adoption[field], false)
    const planBytes = readSourceBytes(root, SOURCE_PLAN_PATH, 64 * 1024 * 1024)
    assert.ok(planBytes.equals(git('show', candidateSha + ':' + SOURCE_PLAN_PATH)))
    const plan = JSON.parse(planBytes)
    for (const [file, content] of [[RECIPIENT_PATH, bytes], [record.provenance.path, provenance]])
      assert.equal(plan.sourceCommitments?.[file], sha(content), 'PRIVATE_EVIDENCE_RECIPIENT_SOURCE_COMMITMENT_REQUIRED')
    return Object.freeze({ publicKeyPem: record.publicKeyPem, keyId: record.keyId,
      spkiSha256: checked.spkiSha256, modulusLength: checked.modulusLength,
      recordSha256: sha(bytes), provenanceSha256: sha(provenance), authority: 'REVIEWED_SOURCE_ADOPTION_ONLY',
      independentDecryptReadback: 'UNVERIFIED' })
  } catch { throw Error('PRIVATE_EVIDENCE_REVIEWED_RECIPIENT_NOT_ADMITTED') }
}

function inspectEvidenceRecipient(publicKeyPem, expectedSpkiSha256) {
  try {
    assert.equal(typeof publicKeyPem, 'string')
    assert.ok(publicKeyPem.length < 16384 && /^-----BEGIN PUBLIC KEY-----\r?\n/.test(publicKeyPem))
    assert.match(expectedSpkiSha256, /^[a-f0-9]{64}$/)
    const key = crypto.createPublicKey(publicKeyPem)
    assert.equal(key.asymmetricKeyType, 'rsa')
    const modulusLength = key.asymmetricKeyDetails?.modulusLength
    assert.ok(Number.isSafeInteger(modulusLength) && modulusLength >= 3072 && modulusLength <= 8192)
    const spkiSha256 = sha(key.export({ type: 'spki', format: 'der' }))
    assert.equal(spkiSha256, expectedSpkiSha256)
    return { key, spkiSha256, modulusLength }
  } catch { throw Error('PRIVATE_EVIDENCE_REVIEWED_RECIPIENT_INVALID') }
}

function sealPrivateEvidenceBytes(plaintext, recipient, aad) {
  assert.ok(Buffer.isBuffer(plaintext) && plaintext.length > 0 && plaintext.length <= MAX_PLAINTEXT_BYTES,
    'PRIVATE_EVIDENCE_PLAINTEXT_BOUND_REQUIRED')
  assert.ok(Buffer.isBuffer(aad) && aad.length > 0 && aad.length <= 4096,
    'PRIVATE_EVIDENCE_CONTEXT_BOUND_REQUIRED')
  // Revalidate the actual key, rather than accepting a caller's summary.
  const checked = inspectEvidenceRecipient(recipient.publicKeyPem, recipient.spkiSha256)
  const secretKey = crypto.randomBytes(32), iv = crypto.randomBytes(12)
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', secretKey, iv)
    cipher.setAAD(aad)
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    return { algorithm: ALGORITHM, aad: aad.toString('base64'), iv: iv.toString('base64'),
      wrappedKey: crypto.publicEncrypt({ key: checked.key, oaepHash: 'sha256' }, secretKey).toString('base64'),
      ciphertext: ciphertext.toString('base64'), tag: cipher.getAuthTag().toString('base64') }
  } finally { secretKey.fill(0) }
}

/** Standard offline decryption for the existing authorized key holder. Callers
 * must independently obtain the trusted ciphertext/index and expected context.
 * This routine asserts no producer identity or institutional key ownership. */
function openPrivateEvidenceBytes(box, privateKey, expectedSpkiSha256, expectedAad) {
  requirePrivateQualificationEnvironment(process.env)
  let secretKey
  try {
    assert.deepEqual(Object.keys(box).sort(), ['algorithm','aad','iv','wrappedKey','ciphertext','tag'].sort())
    assert.equal(box.algorithm, ALGORITHM)
    const key = privateKey?.type === 'private' ? privateKey : crypto.createPrivateKey(privateKey)
    assert.equal(key.asymmetricKeyType, 'rsa')
    assert.equal(sha(crypto.createPublicKey(key).export({ type: 'spki', format: 'der' })), expectedSpkiSha256)
    const decode = (value, maximum) => {
      assert.ok(typeof value === 'string' && value.length > 0 && value.length <= Math.ceil(maximum / 3) * 4)
      const bytes = Buffer.from(value, 'base64')
      assert.ok(bytes.length <= maximum && bytes.toString('base64') === value)
      return bytes
    }
    const aad = decode(box.aad, 4096), iv = decode(box.iv, 12), tag = decode(box.tag, 16)
    assert.ok(Buffer.isBuffer(expectedAad) && aad.equals(expectedAad));assert.equal(iv.length, 12);assert.equal(tag.length, 16)
    secretKey = crypto.privateDecrypt({ key, oaepHash: 'sha256' }, decode(box.wrappedKey, 1024))
    assert.equal(secretKey.length, 32)
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey, iv)
    decipher.setAAD(aad);decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(decode(box.ciphertext, MAX_PLAINTEXT_BYTES)), decipher.final()])
  } catch { throw Error('PRIVATE_EVIDENCE_OFFLINE_DECRYPT_OR_CONTEXT_REFUSED') }
  finally { secretKey?.fill(0) }
}

module.exports = { ALGORITHM, MAX_PLAINTEXT_BYTES, RECIPIENT_PATH, RECIPIENT_PROVENANCE_PATH, PURPOSE,
  inspectEvidenceRecipient, sealPrivateEvidenceBytes, openPrivateEvidenceBytes, readReviewedEvidenceRecipient }
