import { createPublicKey } from 'node:crypto'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { createPinnedInstitutionProvider } from './institution-provider'
import type { InstitutionTransferPorts } from './institution-transfer'
/** Server configuration enables a qualified pinned provider. Nothing in a
 * request installs credentials or enables this runtime. The governed enrollment
 * independently binds these configured principals to each exact attempt.
 */
export function institutionExitRuntime(organizationId:string):InstitutionTransferPorts|null{
 const origin=process.env.UE_INSTITUTION_EXIT_PROVIDER_ORIGIN,bearer=process.env.UE_INSTITUTION_EXIT_PROVIDER_BEARER,
  providerPrincipalId=process.env.UE_INSTITUTION_EXIT_PROVIDER_PRINCIPAL,destinationId=process.env.UE_INSTITUTION_EXIT_DESTINATION,
  witnessId=process.env.UE_INSTITUTION_EXIT_WITNESS_ID,key=process.env.UE_INSTITUTION_EXIT_WITNESS_PUBLIC_KEY_BASE64,
  secret=process.env.EVIDENCE_SEAL_KEY
 if(!origin||!bearer||!providerPrincipalId||!destinationId||!witnessId||!key||!secret)return null
 const publicKey=createPublicKey({key:Buffer.from(key,'base64'),type:'spki',format:'der'})
 if(publicKey.type!=='public'||publicKey.asymmetricKeyType!=='ed25519'||secret.length<32)throw Error('EXIT_RUNTIME_SERVER_CONFIGURATION_INVALID')
 return {transaction:work=>withRLSContext({organizationId},work),secret,provider:createPinnedInstitutionProvider({origin,bearer,providerPrincipalId,destinationId}),witnessKey:{witnessId,publicKey}}
}
