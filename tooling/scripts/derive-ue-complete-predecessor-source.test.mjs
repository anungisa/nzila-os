/** Actual CLI loader/refusal only. No Docker or original restore executed. */
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {it} from 'node:test'
const root=fileURLToPath(new URL('../../',import.meta.url))
it('loads the actual source author and rejects unowned context before reading a baseline or creating output',()=>{
 const parent=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-original-source-refusal-'))),out=path.join(parent,'absent')
 try{
  const result=spawnSync(process.execPath,['--import','tsx',path.join(root,'tooling/scripts/derive-ue-complete-predecessor-source.mts'),'--baseline-binding',path.join(parent,'absent-binding.json'),'--out',out],{
   cwd:root,encoding:'utf8',timeout:30000,env:{...process.env,GITHUB_ACTIONS:'false',GITHUB_REPOSITORY:'unowned/no-author',TSX_TSCONFIG_PATH:path.join(root,'apps/union-eyes/tsconfig.json')}})
  assert.equal(result.status,1);assert.equal(result.signal,null);assert.equal(result.stdout,'')
  assert.equal(result.stderr,'UE_COMPLETE_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING_REFUSED_OR_FAILED\n')
  assert.equal(existsSync(out),false)
 }finally{rmSync(parent,{recursive:true,force:true})}
})
