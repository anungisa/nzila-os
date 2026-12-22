/** Test-only installed-model resolution port. Never mutates the checkout,
 * package store or production configuration. Only public pinned model bytes
 * enter its fresh owned directory; unknown replacements are preserved. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const codes = ['eng', 'fra'] as const
const specifier = (code: typeof codes[number]) => `@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`
export const NATIVE_OCR_MODEL_SPECIFIERS = codes.map(specifier)
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const check = (condition: unknown) => assert.ok(condition, 'OWNED_NATIVE_OCR_MODEL_CUSTODY_REQUIRED')
type Identity = { dev: number; ino: number; size: number; sha256: string }

export function createNativeOcrModelFixture() {
  const sourceRequire = createRequire(import.meta.url), parent = realpathSync(tmpdir()), uid = process.getuid?.()
  check(typeof uid === 'number')
  const parentStat = lstatSync(parent)
  check(parentStat.isDirectory() && !parentStat.isSymbolicLink())
  const root = mkdtempSync(path.join(parent, 'ue-native-ocr-models-'))
  const rootStat = lstatSync(root), directories = new Map<string, { dev: number; ino: number }>(), files = new Map<string, Identity>()
  const sources: Array<{ code: string; packageVersion: string; sha256: string }> = []
  const assetPaths = new Map<string, string>()
  let unavailable = false, preserve = false, failure: null | { code: string; model: 'fra' } = null
  const aside = path.join(root, 'fra.traineddata.gz.unavailable')
  function directory(file: string) {
    const stat = lstatSync(file), expected = directories.get(file)
    check(stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === uid && (stat.mode & 0o777) === 0o700
      && realpathSync(file) === file && expected?.dev === stat.dev && expected.ino === stat.ino)
  }
  function rememberDirectory(file: string) {
    const stat = lstatSync(file); directories.set(file, { dev: stat.dev, ino: stat.ino }); directory(file)
  }
  function parents() {
    const stat = lstatSync(parent)
    check(stat.dev === parentStat.dev && stat.ino === parentStat.ino && stat.isDirectory() && !stat.isSymbolicLink() && realpathSync(parent) === parent)
    for (const file of directories.keys()) directory(file)
  }
  function regular(file: string, expected: Identity) {
    const stat = lstatSync(file)
    check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.uid === uid && (stat.mode & 0o777) === 0o600
      && stat.dev === expected.dev && stat.ino === expected.ino && stat.size === expected.size && realpathSync(file) === file
      && digest(readFileSync(file)) === expected.sha256)
  }
  function put(file: string, bytes: Buffer) {
    const segments = path.relative(root, path.dirname(file)).split(path.sep).filter(Boolean)
    let current = root
    for (const segment of segments) {
      current = path.join(current, segment)
      if (!directories.has(current)) { mkdirSync(current, { mode: 0o700 }); rememberDirectory(current) }
    }
    writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
    const stat = lstatSync(file), identity = { dev: stat.dev, ino: stat.ino, size: stat.size, sha256: digest(bytes) }
    files.set(file, identity); regular(file, identity)
  }
  rememberDirectory(root)
  const checkout = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'))
  check(!root.startsWith(checkout + path.sep) && root !== checkout && rootStat.uid === uid)
  put(path.join(root, 'package.json'), Buffer.from('{"private":true,"name":"owned-native-ocr-models"}\n'))
  for (const code of codes) {
    const source = realpathSync(sourceRequire.resolve(specifier(code))), stat = lstatSync(source)
    const packageDirectory = path.dirname(path.dirname(source)), metadataFile = path.join(packageDirectory, 'package.json')
    const metadataStat = lstatSync(metadataFile), metadataBytes = readFileSync(metadataFile), metadata = JSON.parse(metadataBytes.toString('utf8'))
    check(stat.isFile() && !stat.isSymbolicLink() && stat.uid === uid && metadataStat.isFile() && !metadataStat.isSymbolicLink()
      && metadata.name === '@tesseract.js-data/' + code && metadata.version === '1.0.0'
      && !root.startsWith(packageDirectory + path.sep) && stat.size >= 1024 && stat.size <= 16 * 1024 * 1024)
    const bytes = readFileSync(source), after = lstatSync(source)
    check(stat.dev === after.dev && stat.ino === after.ino && stat.size === after.size
      && bytes.length === stat.size && bytes[0] === 31 && bytes[1] === 139 && digest(readFileSync(source)) === digest(bytes))
    const target = path.join(root, 'node_modules', '@tesseract.js-data', code)
    put(path.join(target, 'package.json'), metadataBytes)
    const asset = path.join(target, '4.0.0_best_int', code + '.traineddata.gz')
    put(asset, bytes); assetPaths.set(specifier(code), asset)
    sources.push({ code, packageVersion: metadata.version, sha256: digest(bytes) })
  }
  const installedRequire = createRequire(path.join(root, 'package.json')), missing = assetPaths.get(specifier('fra'))!
  const missingIdentity = files.get(missing)!
  function healthy() {
    parents(); check(!existsSync(aside))
    for (const [file, identity] of files) regular(file, identity)
    for (const id of NATIVE_OCR_MODEL_SPECIFIERS) check(installedRequire.resolve(id) === assetPaths.get(id))
  }
  healthy()
  return {
    sources,
    resolve(id: string) {
      check(assetPaths.has(id)); parents()
      try {
        const resolved = installedRequire.resolve(id)
        check(resolved === assetPaths.get(id))
        if (!(unavailable && id === specifier('fra'))) regular(resolved, files.get(resolved)!)
        return resolved
      } catch (error) {
        // Record only genuine Node resolution failure for this removed model.
        if (unavailable && id === specifier('fra') && (error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND')
          failure = { code: 'MODULE_NOT_FOUND', model: 'fra' }
        throw error
      }
    },
    makeUnavailable() {
      healthy(); unavailable = true; renameSync(missing, aside)
      parents(); check(!existsSync(missing)); regular(aside, missingIdentity)
    },
    observeFailure(error: unknown) {
      const actual = error as NodeJS.ErrnoException
      if (unavailable && actual?.code === 'ENOENT' && actual.path === missing && actual.syscall === 'open')
        failure = { code: 'ENOENT', model: 'fra' }
    },
    failure: () => failure,
    restore() {
      try {
        parents()
        if (existsSync(aside)) {
          check(!existsSync(missing)); regular(aside, missingIdentity); renameSync(aside, missing)
        }
        regular(missing, missingIdentity); unavailable = false; healthy()
      } catch (error) { preserve = true; throw error }
    },
    dispose() {
      check(!preserve && !unavailable); healthy()
      // Unexpected files or directories mean custody is uncertain: preserve all.
      const known = new Set([...files.keys(), ...directories.keys()])
      for (const dir of directories.keys()) for (const name of readdirSync(dir)) check(known.has(path.join(dir, name)))
      rmSync(root, { recursive: true, force: false }); check(!existsSync(root))
    },
  }
}
