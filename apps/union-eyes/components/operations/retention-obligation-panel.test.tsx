// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import {RetentionObligationPanel} from './retention-obligation-panel'
const id='11111111-1111-4111-8111-111111111111',version='22222222-2222-4222-8222-222222222222'
const model=()=>({obligationId:id,version:{id:version,number:1,contentSha256:'a'.repeat(64)},classes:[{dataClass:'audit_log',decision:'retain',basis:'Immutable evidentiary chain remains retained',reviewAt:'2099-01-01T00:00:00.000Z'}],population:[{relation:'audit_logs',dataClass:'audit_log',state:'retained',observedRows:101,countCapped:true,wholePopulationVerified:false}],copies:[{dataClass:'audit_log',copyId:version,kind:'backup',state:'retained_unverified'}],relationOffset:0,nextRelationOffset:null,dispositionComplete:false,cryptographicErasure:false})
afterEach(cleanup)
it.each([false,true])('reads only source-bound provider copy metadata for adoption (French=%s)',async french=>{
 const api=vi.fn().mockResolvedValue({state:'bound_new_upload',resourceId:id,documentId:version,custodyReceiptId:version,sourceSha256:'b'.repeat(64),custodySha256:'c'.repeat(64),anchorBasis:'current_document_retention',providerReverified:false,dispositionAuthorized:false})
 render(<RetentionObligationPanel api={api} french={french}/>);fireEvent.change(screen.getByLabelText(french?'Identifiant de la version du document':'Document version identity'),{target:{value:id}})
 fireEvent.click(screen.getByText(french?'Lire les références de la copie liée':'Read bound copy references'))
 expect(await screen.findByText('b'.repeat(64))).toBeInTheDocument();expect(screen.getByText(french?/n’autorise aucune suppression/:/nor authorizes disposition/)).toBeInTheDocument()
 expect(api).toHaveBeenCalledWith('/api/admin/retention/primary-sources?action=preview_provider_copy&resourceId='+id)
})
it('shows retained evidence and capped source observations without asserting erasure',async()=>{
 const api=vi.fn().mockResolvedValue(model());render(<RetentionObligationPanel api={api} french={false}/> )
 fireEvent.change(screen.getByLabelText('Adopted obligation identity'),{target:{value:id}});fireEvent.click(screen.getByText('Read decision and residuals'))
 expect(await screen.findByText('≥101')).toBeInTheDocument();expect(screen.getByText(/Retained copy, unverified/)).toBeInTheDocument();expect(screen.getByText(/proves neither copy erasure/)).toBeInTheDocument()
})
it('keeps the same operation identity across uncertain execution and fresh French readback',async()=>{
 const api=vi.fn(async(_path:string,body?:unknown)=>{if(body)throw Error('unknown commit');return model()});render(<RetentionObligationPanel api={api} french/> )
 fireEvent.change(screen.getByLabelText('Identifiant de l’obligation adoptée'),{target:{value:id}});fireEvent.click(screen.getByText('Lire la décision et les résidus'));await screen.findByText('≥101')
 const run=screen.getByText('Exécuter cette page gouvernée');fireEvent.click(run);await screen.findByRole('alert');expect(run).toBeDisabled()
 fireEvent.click(screen.getByText('Lire la décision et les résidus'));await vi.waitFor(()=>expect(screen.getByText('Exécuter cette page gouvernée')).not.toBeDisabled())
 fireEvent.click(screen.getByText('Exécuter cette page gouvernée'));await screen.findByRole('alert')
 const bodies=api.mock.calls.filter(call=>call[1]).map(call=>call[1]);expect(bodies).toHaveLength(2);expect(bodies[0]).toEqual(bodies[1])
})
it.each([false,true])('shows bounded redaction and retained-hold receipts without claiming full erasure (French=%s)',async french=>{
 const api=vi.fn(async(_path:string,body?:unknown)=>body?{operationId:(body as {operationId:string}).operationId,sourceReadback:model(),expiredVerifiedNoticePayloads:0,dispositionComplete:false,primaryEffects:[{id:'33333333-3333-4333-8333-333333333333',relation_name:'claims',resource_id:version,outcome:'redacted',changed_columns:['description']},{id:'44444444-4444-4444-8444-444444444444',relation_name:'messages',resource_id:version,outcome:'held',changed_columns:[]}]}:model())
 render(<RetentionObligationPanel api={api} french={french}/>);fireEvent.change(screen.getByLabelText(french?'Identifiant de l’obligation adoptée':'Adopted obligation identity'),{target:{value:id}})
 fireEvent.click(screen.getByText(french?'Lire la décision et les résidus':'Read decision and residuals'));await screen.findByText('≥101')
 fireEvent.click(screen.getByText(french?'Exécuter cette page gouvernée':'Execute this governed page'))
 expect(await screen.findByText(french?/Champs primaires retirés/:/Primary fields redacted/)).toHaveTextContent('description')
 expect(screen.getByText(french?/Conservé sous gel/:/· Held/)).toBeInTheDocument()
 expect(screen.getByText(french?/ne prouve ni l’effacement/:/proves neither copy erasure/)).toBeInTheDocument()
})
it('recovers a committed provider operation from fresh French readback and preserves its identity after an uncertain outcome',async()=>{
 const job={operationId:'55555555-5555-4555-8555-555555555555',resourceId:'33333333-3333-4333-8333-333333333333',copyId:'44444444-4444-4444-8444-444444444444',planVersionId:version,planSha256:'a'.repeat(64),state:'prepared',outcome:null,wholeCopyErasure:false,cryptographicErasure:false}
 let attempts=0
 const api=vi.fn(async(_path:string,body?:unknown)=>{if(body){attempts++;if(attempts===1)throw Error('unknown outcome');return {...job,state:'recorded',outcome:'absence_verified',providerVersionOnly:true}}return {...model(),providerOperations:[job]}})
 render(<RetentionObligationPanel api={api} french/>);fireEvent.change(screen.getByLabelText('Identifiant de l’obligation adoptée'),{target:{value:id}});fireEvent.click(screen.getByText('Lire la décision et les résidus'))
 const dispatch=await screen.findByText('Exécuter ou rapprocher cette génération');fireEvent.click(dispatch);await screen.findByRole('alert');expect(dispatch).toBeDisabled()
 fireEvent.click(screen.getByText('Lire la décision et les résidus'));await vi.waitFor(()=>expect(screen.getByText('Exécuter ou rapprocher cette génération')).not.toBeDisabled())
 fireEvent.click(screen.getByText('Exécuter ou rapprocher cette génération'));expect(await screen.findByText(/Absence de cette génération vérifiée/)).toBeInTheDocument()
 const bodies=api.mock.calls.filter(call=>call[1]).map(call=>call[1]);expect(bodies).toHaveLength(2);expect(bodies[0]).toEqual(bodies[1]);expect(bodies[0]).toEqual({action:'dispatch_provider_copy',operationId:job.operationId,resourceId:job.resourceId,planVersionId:version,planSha256:'a'.repeat(64)})
})
