/** Prospective source artefacts only. Does not connect to a database or register a migration. */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { assertCurrentSourceCommitments, type V2Plan } from './bootstrap-v2/source'
import { followonSourceProgrammes, renderFollowonSource } from './bootstrap-v2/followon-source-programmes'

const args = process.argv.slice(2)
if (args.some(arg => arg !== '--check' && !arg.startsWith('--source-plan=')) || args.filter(arg=>arg==='--check').length>1 || args.filter(arg=>arg.startsWith('--source-plan=')).length>1) throw Error('Only --check and one --source-plan=<current-source-plan> are supported')
const sourcePlanPath=args.find(arg=>arg.startsWith('--source-plan='))?.slice('--source-plan='.length)
const check=args.includes('--check')
let plan:V2Plan|undefined
if(sourcePlanPath){
 plan=JSON.parse(readFileSync(sourcePlanPath,'utf8')) as V2Plan
 if(plan.contractVersion!=='2.0'||plan.lineage!=='PROSPECTIVE_UE_BOOTSTRAP_V2')throw Error('Current canonical source plan required')
 assertCurrentSourceCommitments(plan)
}
const increments=followonSourceProgrammes(plan)
for(const increment of increments){
 for(const [suffix,direction]of [['.sql','forward'],['.rollback.sql','rollback']]as const){
  const content=renderFollowonSource(increment,direction)
  const target=fileURLToPath(new URL(`../db/migrations-platform/${increment.name}${suffix}`,import.meta.url))
  if(check){if(readFileSync(target,'utf8')!==content)throw Error(`Prospective authority source differs: ${target}`)}
  else writeFileSync(target,content)
 }
}
console.log(`${check ? 'Verified' : 'Generated'} ${increments.length * 2} unregistered source artefacts; no database or migration journal accessed${sourcePlanPath?'':'; 0142 requires an exact current --source-plan and is not generated from stale or target geometry'}`)
