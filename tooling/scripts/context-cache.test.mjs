import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { candidateCache, toolDigest, cacheRoot } from './context-cache.mjs'

const commit='a'.repeat(40),other='b'.repeat(40)
test('an entry is reused only for its exact commit, namespace and tool digest, verifies its own digest, and is private',()=>{
  const root=mkdtempSync(join(tmpdir(),'nzila-cache-'))
  try {
    const toolFile=join(root,'tool.mjs');writeFileSync(toolFile,'v1');const tool=toolDigest([toolFile])
    const cache=candidateCache({commit,namespace:'inventory',tool,root})
    assert.equal(cache.get(),undefined);cache.set({paths:3});assert.deepEqual(cache.get(),{paths:3});assert.deepEqual(cache.stats,{hits:1,misses:1,rejected:0})
    assert.equal(candidateCache({commit:other,namespace:'inventory',tool,root}).get(),undefined)
    writeFileSync(toolFile,'v2');assert.equal(candidateCache({commit,namespace:'inventory',tool:toolDigest([toolFile]),root}).get(),undefined)
    const dir=join(root,'inventory'),file=join(dir,readdirSync(dir)[0])
    assert.equal(statSync(dir).mode&0o777,0o700);assert.equal(statSync(file).mode&0o777,0o600)
    writeFileSync(file,readFileSync(file,'utf8').replace('"paths":3','"paths":4'));const tampered=candidateCache({commit,namespace:'inventory',tool,root})
    assert.equal(tampered.get(),undefined);assert.equal(tampered.stats.rejected,1)
    assert.throws(()=>candidateCache({commit:'HEAD',namespace:'inventory',tool,root}));assert.throws(()=>candidateCache({commit,namespace:'../x',tool,root}))
    assert.equal(cacheRoot({NZILA_ICM_CACHE:'off'}),null);const off=candidateCache({commit,namespace:'inventory',tool,root:null});const value={paths:1};assert.equal(off.set(value),value);assert.equal(off.get(),undefined)
  } finally { rmSync(root,{recursive:true,force:true}) }
})
