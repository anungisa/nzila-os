// @vitest-environment jsdom
import { afterEach,expect,it,vi } from 'vitest'
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import {PrivacyNoticeDeliveryPanel} from './privacy-notice-delivery-panel'
const noticeId='33333333-3333-4333-8333-333333333333',base='/api/admin/operations/incidents/11111111-1111-4111-8111-111111111111/notices/'+noticeId+'/delivery'
const model=(status:string|null)=>({noticeId,delivery:status?{status,attempts:status==='failed'?3:1,attempt_budget:3,provider_receipt:null}:null})
afterEach(cleanup)
it('requires a successful read before queueing and submits the exact approved content to the notice identity',async()=>{
 let queued=false
 const api=vi.fn(async(_path:string,body?:unknown)=>{if(body)queued=true;return model(queued?'pending':null)})
 render(<PrivacyNoticeDeliveryPanel base={base} approved french={false} api={api}/> )
 expect(screen.queryByRole('form')).not.toBeInTheDocument()
 fireEvent.click(screen.getByText('Refresh delivery'))
 const form=await screen.findByRole('form',{name:'Queue encrypted delivery'})
 fireEvent.change(within(form).getByRole('textbox'),{target:{value:'Exact independently approved synthetic notice content'}})
 fireEvent.submit(form)
 expect(await screen.findByRole('status')).toHaveTextContent('Pending · 1/3')
 expect(api).toHaveBeenCalledWith(base,{action:'queue',content:'Exact independently approved synthetic notice content'})
})
it('keeps an uncertain mutation disabled until independent readback and prevents duplicate pending requests',async()=>{
 let rejectSend:((reason:Error)=>void)|undefined
 const api=vi.fn(async(_path:string,body?:unknown)=>body?new Promise<never>((_resolve,reject)=>{rejectSend=reject}):model('pending'))
 render(<PrivacyNoticeDeliveryPanel base={base} approved french={false} api={api}/> )
 fireEvent.click(screen.getByText('Refresh delivery'));await screen.findByRole('status')
 const dispatch=screen.getByText('Send or reconcile receipt');fireEvent.click(dispatch);fireEvent.click(dispatch)
 expect(api.mock.calls.filter(call=>call[1])).toHaveLength(1)
 rejectSend!(Error('unknown commit'))
 await screen.findByRole('alert');expect(dispatch).toBeDisabled()
 fireEvent.click(screen.getByText('Refresh delivery'))
 await vi.waitFor(()=>expect(dispatch).not.toBeDisabled())
})
it('offers only read-only reconciliation for an exhausted French intent and no actions for a revoked one',async()=>{
 let status='failed'
 const api=vi.fn(async()=>model(status))
 render(<PrivacyNoticeDeliveryPanel base={base} approved french api={api}/> )
 fireEvent.click(screen.getByText('Actualiser la livraison'));expect(await screen.findByRole('status')).toHaveTextContent('Budget épuisé')
 fireEvent.click(screen.getByText('Envoyer ou rapprocher le reçu'))
 await vi.waitFor(()=>expect(api).toHaveBeenCalledWith(base,{action:'reconcile'}))
 await vi.waitFor(()=>expect(screen.getByText('Actualiser la livraison')).not.toBeDisabled())
 status='revoked';fireEvent.click(screen.getByText('Actualiser la livraison'))
 await vi.waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Tentative révoquée'))
 expect(screen.queryByText('Envoyer ou rapprocher le reçu')).not.toBeInTheDocument()
 expect(screen.queryByRole('form')).not.toBeInTheDocument()
})
