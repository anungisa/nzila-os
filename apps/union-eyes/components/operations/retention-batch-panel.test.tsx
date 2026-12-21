// @vitest-environment jsdom
import { afterEach,expect,it,vi } from 'vitest'
import { cleanup,fireEvent,render,screen } from '@testing-library/react'
import { RetentionBatchPanel } from './retention-batch-panel'
import '@testing-library/jest-dom/vitest'
afterEach(cleanup)
it('retains the same operation identity after uncertain commit and requires an exact readback',async()=>{
 const requests:unknown[]=[]
 const api=vi.fn(async(_path:string,body?:unknown)=>{requests.push(body);if(requests.length===1)throw Error('unknown commit');return{operationId:(body as {operationId:string}).operationId,replayed:true,maximumPrimaryRowsPerClass:100,fullPopulationReconciled:false,requiresNextBatch:false,cryptographicErasure:false,receipts:[{id:crypto.randomUUID(),dataClass:'import_held_source',eligible:0,disposed:0,held:0},{id:crypto.randomUUID(),dataClass:'inbound_payload',eligible:1,disposed:1,held:0}]}})
 render(<RetentionBatchPanel api={api} french={false}/>);fireEvent.click(screen.getByText('Run bounded batch'))
 fireEvent.click(await screen.findByText('Read back or retry the same batch'))
 expect(await screen.findByRole('status')).toHaveTextContent('Batch recorded');expect(requests[0]).toEqual(requests[1]);expect(screen.getByText(/External copies/)).toBeInTheDocument()
})
it('refuses a mismatched receipt and presents a truthful French retry',async()=>{
 const api=vi.fn(async()=>({operationId:crypto.randomUUID(),receipts:[]}))
 render(<RetentionBatchPanel api={api} french/>);fireEvent.click(screen.getByText('Exécuter un lot borné'));expect(await screen.findByRole('alert')).toHaveTextContent('Résultat non confirmé')
})
