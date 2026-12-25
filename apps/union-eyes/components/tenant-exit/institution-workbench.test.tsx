// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {InstitutionWorkbench} from './institution-workbench'
const org='11111111-1111-4111-8111-111111111111',programme='22222222-2222-4222-8222-222222222222',version='33333333-3333-4333-8333-333333333333',operation='44444444-4444-4444-8444-444444444444'
const hash='a'.repeat(64)
const view={organizationId:org,programmeId:programme,actorId:'institution-operator',phase:'exported',catalogue:{catalogueSha256:hash,relations:[]},inventory:{versionId:version,contentSha256:hash},pending:[],classification:{version:{id:version,contentSha256:hash,approvalRequestId:version,approvedAt:'2026-12-16T15:00:00Z',liveQuorum:true},content:{schema:'ue.exit-institution-classification.v1',state:'active',organizationId:org,programmeId:programme,capturePrincipalId:'institution-operator',purpose:'institutional_successor',recipientId:'adopted-recipient',destinationId:'adopted-destination',transferOperationId:operation,recipientEncryption:{algorithm:'RSA-OAEP-256',sha256:hash},informationInventory:{versionId:version,contentSha256:hash},catalogueSha256:hash,validFrom:1,expiresAt:9999999999999,relations:[],sourceInstrument:'Independent synthetic institutional authority'}},enrollment:{id:version,contentSha256:hash,approvalRequestId:version,approvedAt:'2026-12-16T15:00:00Z',liveQuorum:true},provider:{providerPrincipalId:'pinned-provider',destinationId:'adopted-destination',witnessId:'independent-witness',witnessKeySha256:hash},transfer:{operationId:operation,uploadedParts:2,finished:false,recipientDecryptionVerified:false,manifestDelivered:false,objectSetSha256:null,recipientEncryptionSha256:null},closure:null}
const ok=(data:unknown)=>new Response(JSON.stringify({success:true,data}))
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
it.each([['en','Read catalogue and current approvals','Transfer remains unverified'],['fr','Lire le catalogue et les approbations actuelles','Le transfert reste non vérifié']] as const)('shows actual adopted tuple and incomplete durable progress (%s)',async(locale,load,unverified)=>{
 const fetch=vi.fn().mockResolvedValue(ok(view));vi.stubGlobal('fetch',fetch)
 render(<InstitutionWorkbench programmeId={programme} organizationId={org} locale={locale}/>)
 fireEvent.click(screen.getByRole('button',{name:load}))
 expect(await screen.findByText('adopted-recipient')).toBeInTheDocument()
 expect(screen.getByText('adopted-destination')).toBeInTheDocument()
 expect(screen.getByText(operation)).toBeInTheDocument()
 expect(screen.getByText(unverified)).toBeInTheDocument()
 expect(fetch).toHaveBeenCalledTimes(1)
})
it('refuses a response for a different institution',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(ok({...view,organizationId:version})))
 render(<InstitutionWorkbench programmeId={programme} organizationId={org} locale="en"/>)
 fireEvent.click(screen.getByRole('button',{name:'Read catalogue and current approvals'}))
 expect(await screen.findByRole('alert')).toBeInTheDocument()
 expect(screen.queryByText('adopted-recipient')).not.toBeInTheDocument()
})
it('uses the prebound terminal receipt without rebinding the ended administrator',async()=>{
 const report={allAccessEnded:true,residualClosureVerified:true,retainedContinuityVerified:true,disposalAuthorized:false,wholePopulationVerified:false}
 const fetch=vi.fn().mockResolvedValueOnce(ok({...view,phase:'delivered'})).mockResolvedValueOnce(ok({report}));vi.stubGlobal('fetch',fetch)
 render(<InstitutionWorkbench programmeId={programme} organizationId={org} locale="en"/>)
 fireEvent.click(screen.getByRole('button',{name:'Read catalogue and current approvals'}))
 fireEvent.click(await screen.findByRole('button',{name:'Execute adopted institution access closure'}))
 expect((await screen.findAllByText('Institution access ended; accepted retention continues')).length).toBeGreaterThan(0)
 expect(screen.getByText(/No deletion or cryptographic erasure is asserted/)).toBeInTheDocument()
 expect(fetch).toHaveBeenCalledTimes(2)
 expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({action:'terminate_access'})
})
