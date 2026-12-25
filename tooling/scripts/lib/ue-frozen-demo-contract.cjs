/* eslint-disable @typescript-eslint/no-require-imports -- synchronous config-owned constants; no ESM loader graph. */
/** One dependency-free closed programme definition shared by Playwright's CJS
 * config boundary and the ESM evidence consumer. No setup or provider effects. */
const assert=require('node:assert/strict')
const SUPPLEMENT_PHASE='frozen-demo-rehearsal'
const SUPPLEMENT_MANIFEST='apps/union-eyes/e2e/helpers/frozen-demo-rehearsal-manifest.json'
const MATRIX_PHASES=Object.freeze(['packet','negative-demo','demo-02','demo-04','demo-05','demo-06','demo-07','demo-08','demo-10',SUPPLEMENT_PHASE])
const VIEWPORTS=Object.freeze({desktop:Object.freeze({width:1440,height:900}),mobile:Object.freeze({width:390,height:844})})
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function validateSupplementManifest(manifest){
 assert.ok(manifest?.schema==='UE_FROZEN_DEMO_REHEARSAL_MANIFEST/1'&&manifest.config==='playwright.frozen-demo-rehearsal.config.ts'&&manifest.file==='e2e/frozen-demo-rehearsal/qualified-joins.spec.ts'&&manifest.workers===1&&manifest.retries===0&&manifest.repeatEach===1,'UX05_SUPPLEMENT_MANIFEST_REQUIRED')
 assert.ok(Array.isArray(manifest.cells)&&manifest.cells.length===12,'UX05_EXACT_TWELVE_CELLS_REQUIRED')
 const titles={'Demo-01':'qualified MFA filing and unrelated-member boundary','Demo-08':'qualified independent appointment and atomic succession','Demo-09':'qualified five refusal gates after exact packet'},seen=new Set()
 for(const cell of manifest.cells){
  assert.ok(Object.hasOwn(titles,cell.demoId)&&['en-CA','fr-CA'].includes(cell.locale)&&Object.hasOwn(VIEWPORTS,cell.project),'UX05_SUPPLEMENT_CELL_REFUSED')
  assert.ok(cell.cellId===`${cell.demoId}/${cell.locale}/${cell.project}`&&!seen.has(cell.cellId)&&same(cell.viewport,VIEWPORTS[cell.project])&&same(cell.titlePath,[cell.demoId.replace('-','')+' '+titles[cell.demoId]+' · '+cell.locale]),'UX05_SUPPLEMENT_CELL_IDENTITY_REFUSED');seen.add(cell.cellId)
 }
 return{config:manifest.config,files:[manifest.file],projects:['desktop','mobile'],expectedInstances:12,repeatEach:1,zeroSkipped:true,runtimeProfile:'default-off',env:{},assertions:manifest.cells.map(cell=>({project:cell.project,file:manifest.file,titlePath:cell.titlePath}))}
}
const phaseRequiresDemoEvidence=phaseId=>MATRIX_PHASES.includes(phaseId)||phaseId==='legacy-runtime-main'
module.exports={SUPPLEMENT_PHASE,SUPPLEMENT_MANIFEST,MATRIX_PHASES,VIEWPORTS,validateSupplementManifest,phaseRequiresDemoEvidence}
