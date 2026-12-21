/** Real served automated UX observations only. These checks cover a subset of
 * barriers and do not establish accessibility conformance or real-device parity.
 */
import {expect,type Locator,type Page,type TestInfo} from '@playwright/test'
import {runAxe,blockingViolations,describeViolations} from '../helpers/accessibility'
import {inspectVisualStructure,waitForVisualReadiness} from '../helpers/visual-acceptance'
import type {ViewportProfile} from './viewport-profile'

export async function assertRecoveryExperience(input:{page:Page;panel:Locator;info:TestInfo;locale:'en'|'fr';profile:ViewportProfile;phase:'proposal-ready'|'admitted-pending'|'settled-verified'}){
 const{page,panel,info,locale,profile,phase}=input
 await waitForVisualReadiness(page)
 expect(info.project.name).toBe(`enabled-${profile}`)
 expect(page.viewportSize()).toEqual(info.project.use.viewport)
 await expect(page.locator('html')).toHaveAttribute('lang',new RegExp(`^${locale}(?:-|$)`))
 const visible=await panel.innerText()
 expect(visible).not.toMatch(/MISSING_MESSAGE|\[object Object\]|Application error|Internal Server Error|Unhandled Runtime Error/)
 if(locale==='fr')expect(visible).not.toMatch(/Governed proof recovery|Request independent recovery review|Admit approved recovery|Failed to load|Something went wrong/)
 const structure=await inspectVisualStructure(page)
 expect(structure.documentOverflow,'the actual page must not scroll horizontally').toBe(false)
 expect(structure.criticalFailures,'visible navigation and primary controls must not be clipped or blocked').toEqual([])
 const a11y=await runAxe(page)
 expect(blockingViolations(a11y.violations),describeViolations(a11y.violations)).toEqual([])
 await info.attach(`ux-${profile}-${locale}-${phase}.json`,{contentType:'application/json',body:Buffer.from(JSON.stringify({profile,locale,phase,
  viewport:page.viewportSize(),documentLanguage:await page.locator('html').getAttribute('lang'),structure,a11y,
  automatedChecksOnly:true,screenReaderAndVisualReview:'NOT_EVALUATED',accessibilityConformance:'NOT_EVALUATED',realDeviceEvidence:'NOT_EVALUATED'}))})
}
