/** Real child/privacy boundary controls; no browser, database or provider qualification. */
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, writeFileSync, readFileSync, lstatSync, chmodSync, existsSync, rmSync, symlinkSync, realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {captureFrozenDemoCommand, readFrozenDemoPrivateJson, assertFrozenDemoPrivateDirectory} from './ue-frozen-demo-private.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const launcher = path.join(root, 'tooling/scripts/qualify-ue-frozen-demo-private.mjs')
const preload = path.join(root, 'tooling/scripts/lib/ue-private-qualification-preload.cjs')
const helper = path.join(root, 'tooling/scripts/lib/ue-frozen-demo-private.mjs')
const publicLauncher = path.join(root, 'tooling/scripts/qualify-ue-frozen-demo-private.py')
const cleanEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(?:NODE_OPTIONS|NODE_DEBUG|NODE_DEBUG_NATIVE|DEBUG|PW|PLAYWRIGHT|ESBUILD_BINARY_PATH|TSX_TSCONFIG_PATH)/.test(key)))
const owned = () => {const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'ue-demo-private-test-'))); chmodSync(directory, 0o700); return directory}
const run = (args, env) => spawnSync(process.execPath, args, {cwd:root, env, encoding:'utf8', timeout:15000, maxBuffer:1024*1024})

test('actual public parent refuses debug before any TSX loader or credential-bearing spawn', () => {
  const directory = owned(), marker = path.join(directory, 'loader-ran'), canary = 'synthetic-private-demo-bearer-4f700a'
  try {
    const result = run([launcher, '--run-owned', 'Demo-03'], {...cleanEnvironment(), NODE_DEBUG:'child_process',
      RESEND_API_KEY:canary, ESBUILD_BINARY_PATH:marker})
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr, 'UE_FROZEN_DEMO_PRIVATE_RECIPE_REFUSED_OR_FAILED\n')
    assert.ok(!(result.stdout + result.stderr).includes(canary))
    assert.equal(existsSync(marker), false)
  } finally {rmSync(directory, {recursive:true})}
})

test('CLI enforcing preload refuses an actual import hook before it can run', () => {
  const directory = owned(), marker = path.join(directory, 'hook-ran'), hook = path.join(directory, 'hook.mjs')
  const canary = 'synthetic-private-demo-hook-2b910d'
  try {
    writeFileSync(hook, `import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(marker)},'ran');console.log(process.env.RESEND_API_KEY)`, {mode:0o600})
    const result = run(['--require', preload, launcher, '--run-owned', 'Demo-03'], {...cleanEnvironment(), RESEND_API_KEY:canary, NODE_OPTIONS:'--import '+hook})
    assert.equal(result.status, 1)
    assert.equal(existsSync(marker), false)
    assert.ok(!(result.stdout + result.stderr).includes(canary))
    assert.match(result.stderr, /PRIVATE_PHASE_NODE_HOOK_REFUSED/)
  } finally {rmSync(directory, {recursive:true})}
})

test('public non-Node admission refuses actual require and import hooks before Node starts with the original environment', () => {
  const directory = owned(), canary = 'synthetic-private-demo-pre-node-f537a4'
  try {
    for (const kind of ['require','import']) {
      const marker = path.join(directory,kind+'-ran'), hook = path.join(directory,'hook-'+kind+(kind==='require'?'.cjs':'.mjs'))
      writeFileSync(hook, kind==='require'
        ? `require('node:fs').writeFileSync(${JSON.stringify(marker)},'ran');console.log(process.env.RESEND_API_KEY)`
        : `import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(marker)},'ran');console.log(process.env.RESEND_API_KEY)`, {mode:0o600})
      const result = spawnSync('python3',['-I','-S',publicLauncher,'--run-owned','Demo-03'],{cwd:root,
        env:{...cleanEnvironment(),PATH:path.dirname(process.execPath)+path.delimiter+process.env.PATH,RESEND_API_KEY:canary,NODE_OPTIONS:'--'+kind+' '+hook},encoding:'utf8',timeout:15000})
      assert.equal(result.status,1);assert.equal(result.stdout,'')
      assert.equal(result.stderr,'UE_FROZEN_DEMO_PRIVATE_RECIPE_REFUSED_OR_FAILED\n')
      assert.ok(!(result.stdout+result.stderr).includes(canary));assert.equal(existsSync(marker),false)
    }
  } finally {rmSync(directory,{recursive:true})}
})

test('public non-Node admission refuses actual parent spawn diagnostics without exposing environment data', () => {
  const canary = 'synthetic-private-demo-pre-node-debug-a168ec'
  const result = spawnSync('python3',['-I','-S',publicLauncher,'--run-owned','Demo-03'],{cwd:root,
    env:{...cleanEnvironment(),PATH:path.dirname(process.execPath)+path.delimiter+process.env.PATH,RESEND_API_KEY:canary,NODE_DEBUG:'child_process'},encoding:'utf8',timeout:15000})
  assert.equal(result.status,1);assert.equal(result.stdout,'')
  assert.equal(result.stderr,'UE_FROZEN_DEMO_PRIVATE_RECIPE_REFUSED_OR_FAILED\n')
  assert.ok(!(result.stdout+result.stderr).includes(canary))
})

test('same isolated broker admits the genuine normal policy and refuses unexpected or overflowing output', () => {
  const directory = owned(), policy = path.join(root,'tooling/scripts/lib/ue-private-qualification-environment.cjs')
  try {
    const normalCode = `import runpy,json,pathlib\nm=runpy.run_path(${JSON.stringify(publicLauncher)})\nm['admit_environment'](${JSON.stringify(process.execPath)},pathlib.Path(${JSON.stringify(policy)}),json.dumps({'NODE_OPTIONS':'--max-old-space-size=1024'}).encode())\nprint('ACTUAL_POLICY_ACCEPTED')`
    const normal = spawnSync('python3',['-I','-S','-c',normalCode],{env:cleanEnvironment(),encoding:'utf8',timeout:15000})
    assert.equal(normal.status,0);assert.equal(normal.stdout,'ACTUAL_POLICY_ACCEPTED\n');assert.equal(normal.stderr,'')
    for (const overflow of [false,true]) {
      const fixture = path.join(directory,overflow?'overflow.cjs':'unexpected.cjs')
      const canary = 'synthetic-private-demo-broker-output-e0e652'
      writeFileSync(fixture, `module.exports.requirePrivateQualificationEnvironment=()=>{console.log(${JSON.stringify(canary)}${overflow?".repeat(1000)":''});${overflow?'setInterval(()=>{},1000)':''}}`,{mode:0o600})
      const code = `import runpy,pathlib\nm=runpy.run_path(${JSON.stringify(publicLauncher)})\ntry:m['admit_environment'](${JSON.stringify(process.execPath)},pathlib.Path(${JSON.stringify(fixture)}),b'{}')\nexcept BaseException:print('BROKER_OUTPUT_REFUSED');raise SystemExit(1)`
      const result = spawnSync('python3',['-I','-S','-c',code],{env:cleanEnvironment(),encoding:'utf8',timeout:15000})
      assert.equal(result.status,1);assert.equal(result.stdout,'BROKER_OUTPUT_REFUSED\n');assert.equal(result.stderr,'')
      assert.ok(!(result.stdout+result.stderr).includes(canary))
    }
  } finally {rmSync(directory,{recursive:true})}
})

test('normal real child runs under enforcing preload while stdout and stderr stay private', async () => {
  const directory = owned(), canary = 'synthetic-private-demo-child-7ce99b'
  try {
    const result = await captureFrozenDemoCommand({args:['--input-type=module','-e',
      `import assert from 'node:assert/strict';assert.ok(process.execArgv.includes(${JSON.stringify(preload)}));console.log(process.env.RESEND_API_KEY);console.error('private diagnostic')`],
      cwd:root, environment:{...cleanEnvironment(), RESEND_API_KEY:canary}, directory, timeoutMs:10000})
    assert.ok(!JSON.stringify(result).includes(canary))
    assert.match(result.diagnosticsSha256, /^[a-f0-9]{64}$/)
    const log = path.join(result.directory, 'diagnostics.log')
    assert.ok(readFileSync(log,'utf8').includes(canary))
    assert.equal(lstatSync(log).mode & 0o777, 0o600)
    assert.equal(lstatSync(result.directory).mode & 0o777, 0o700)
    const execution = readFrozenDemoPrivateJson(path.join(result.directory,'execution.json'))
    assert.equal(execution.status, 'passed')
    assert.equal(execution.result.reaped, true)
  } finally {rmSync(directory, {recursive:true})}
})

test('nonzero child cannot become a pass or expose raw failure text', async () => {
  const directory = owned(), canary = 'synthetic-private-demo-failure-b0dbf8'
  try {
    await assert.rejects(captureFrozenDemoCommand({args:['-e', `console.error(${JSON.stringify(canary)});process.exitCode=7`],
      cwd:root, environment:cleanEnvironment(), directory, timeoutMs:10000}), error => {
      assert.equal(String(error), 'AssertionError [ERR_ASSERTION]: UE_FROZEN_DEMO_PRIVATE_CHILD_FAILED')
      assert.ok(!String(error).includes(canary)); return true
    })
  } finally {rmSync(directory, {recursive:true})}
})

test('capture checks actual parent diagnostics even when child environment is stripped', () => {
  const directory = owned(), marker = path.join(directory,'child-ran'), canary = 'synthetic-private-demo-parent-e4922f'
  try {
    const code = `const {captureFrozenDemoCommand}=await import(${JSON.stringify(helper)});try{await captureFrozenDemoCommand({args:['-e',${JSON.stringify(`require('node:fs').writeFileSync(${JSON.stringify(marker)},'ran')`)}],cwd:${JSON.stringify(root)},environment:{PATH:process.env.PATH,RESEND_API_KEY:process.env.RESEND_API_KEY},directory:${JSON.stringify(directory)}})}catch{console.log('REFUSED');process.exitCode=1}`
    const result = run(['--input-type=module','-e',code], {...cleanEnvironment(), NODE_DEBUG:'child_process', RESEND_API_KEY:canary})
    assert.equal(result.status, 1); assert.equal(result.stdout,'REFUSED\n')
    assert.ok(!(result.stdout+result.stderr).includes(canary)); assert.equal(existsSync(marker),false)
  } finally {rmSync(directory, {recursive:true})}
})

test('private JSON malformed payload never appears in its error', () => {
  const directory = owned(), file = path.join(directory,'malformed.json'), canary = 'synthetic-private-demo-malformed-b37322'
  try {
    writeFileSync(file, '{'+canary, {mode:0o600})
    assert.throws(() => readFrozenDemoPrivateJson(file), error => {
      assert.equal(String(error),'Error: UE_FROZEN_DEMO_PRIVATE_JSON_REQUIRED');assert.ok(!String(error).includes(canary));return true
    })
  } finally {rmSync(directory, {recursive:true})}
})

test('world-readable or symlink custody refuses before a child can start', async () => {
  const directory = owned(), alias = directory+'-alias'
  try {
    chmodSync(directory,0o755);assert.throws(()=>assertFrozenDemoPrivateDirectory(directory),/PRIVATE_DIRECTORY_REQUIRED/)
    chmodSync(directory,0o700);symlinkSync(directory,alias);assert.throws(()=>assertFrozenDemoPrivateDirectory(alias),/PRIVATE_DIRECTORY_REQUIRED/)
  } finally {if(existsSync(alias))rmSync(alias);rmSync(directory,{recursive:true})}
})

test('actual TSX library import exposes unchanged recipes without running, while legacy direct execution refuses', () => {
  const recipe = path.join(root, 'apps/union-eyes/e2e/helpers/frozen-demo-source-recipes.ts')
  const code = `import assert from 'node:assert/strict';const {tsImport}=await import('tsx/esm/api');const m=await tsImport(${JSON.stringify(recipe)},import.meta.url);const api=m.default??m;assert.equal(typeof api.runFrozenDemoSourceRecipe,'function');assert.deepEqual(Object.keys(api.FROZEN_DEMO_SOURCE_RECIPES).sort(),['Demo-02','Demo-03','Demo-04','Demo-05','Demo-06','Demo-07','Demo-08','Demo-09','Demo-10']);console.log('IMPORTED_WITHOUT_EXECUTION')`
  const imported = run(['--require',preload,'--input-type=module','-e',code],cleanEnvironment())
  assert.equal(imported.status,0, 'Actual source library must load without invoking Git, browser, database or provider effects')
  assert.equal(imported.stdout,'IMPORTED_WITHOUT_EXECUTION\n');assert.equal(imported.stderr,'')
  const direct = run(['--require',preload,'--import','tsx',recipe,'--run-owned','Demo-03'],cleanEnvironment())
  assert.equal(direct.status,1);assert.equal(direct.stdout,'')
  assert.equal(direct.stderr,'UE_FROZEN_DEMO_ISOLATED_PYTHON_LAUNCHER_REQUIRED\n')
})
