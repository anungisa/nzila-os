import {beforeEach,describe,expect,it,vi} from 'vitest'
const ports=vi.hoisted(()=>({sendEmail:vi.fn(),redirect:vi.fn(),translations:vi.fn()}))
vi.mock('@/lib/email-service',()=>({sendEmail:ports.sendEmail}))
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn(),warn:vi.fn()}}))
vi.mock('next/navigation',()=>({redirect:ports.redirect}))
vi.mock('next-intl/server',()=>({getTranslations:ports.translations}))
vi.mock('@/components/auth/auth-page-layout',()=>({default:()=>null}))
vi.mock('@/components/auth/reset-password-form',()=>({ResetPasswordForm:()=>null}))
import InvitePage from '@/app/[locale]/(auth)/invite/accept/page'
import MagicPage from '@/app/[locale]/(auth)/magic-link/verify/page'
import ResetPage,{generateMetadata} from '@/app/[locale]/(auth)/reset-password/page'
import {sendInviteEmail,sendMagicLinkEmail,sendPasswordResetEmail} from '../auth-emails'
import {publicAuthEmailLanding} from '../auth-email-landing'

beforeEach(()=>{
 vi.clearAllMocks();ports.sendEmail.mockResolvedValue({success:true,messageId:'synthetic'})
 ports.translations.mockResolvedValue((key:string)=>key)
 ports.redirect.mockImplementation(()=>{throw Error('NEXT_REDIRECT')})
})
const token='opaque+token/&?=<>é'
describe('actual auth email URLs reach the localized single-use entrypoints',()=>{
 for(const locale of ['en-CA','fr-CA'] as const)for(const[kind,send,page]of[
  ['invite',sendInviteEmail,InvitePage],['magic',sendMagicLinkEmail,MagicPage],
 ]as const)it(`${kind} ${locale} preserves bearer and explicit language through its actual page`,async()=>{
  await send({to:'synthetic@example.invalid',token,role:'member',expiresAt:new Date(Date.now()+60000),locale})
  const message=ports.sendEmail.mock.calls[0][0],href=String(message.html).match(/href="([^"]+)"/)?.[1].replaceAll('&amp;','&')
  expect(href).toBeTruthy();const url=new URL(href!)
  expect(url.pathname).toBe(`/${locale}/${kind==='invite'?'invite/accept':'magic-link/verify'}`)
  expect(url.searchParams.get('token')).toBe(token)
  await expect(page({params:Promise.resolve({locale}),searchParams:Promise.resolve({token:url.searchParams.get('token')!})})).rejects.toThrow('NEXT_REDIRECT')
  const landing=new URL(ports.redirect.mock.calls[0][0],'https://synthetic.invalid')
  expect(landing.pathname).toBe(kind==='invite'?'/invite/accept':'/magic-link/verify')
  expect(landing.searchParams.get('token')).toBe(token);expect(landing.searchParams.get('locale')).toBe(locale)
 })
 for(const locale of ['en-CA','fr-CA'] as const)it(`reset ${locale} resolves its actual page and metadata in the URL language`,async()=>{
  await sendPasswordResetEmail({to:'synthetic@example.invalid',token,expiresAt:new Date(Date.now()+60000),locale})
  const href=String(ports.sendEmail.mock.calls[0][0].html).match(/href="([^"]+)"/)?.[1].replaceAll('&amp;','&')
  const url=new URL(href!);expect(url.pathname).toBe(`/${locale}/reset-password`);expect(url.searchParams.get('token')).toBe(token)
  const props={params:Promise.resolve({locale})};expect(await ResetPage(props)).toBeTruthy();expect(await generateMetadata(props)).toEqual({title:'resetMetaTitle',description:'resetMetaDescription'})
  expect(ports.translations.mock.calls).toEqual([[{locale,namespace:'passwordRecovery'}],[{locale,namespace:'passwordRecovery'}]])
 })
 it('refuses to select among duplicated bearer values',()=>{
  const url=new URL(publicAuthEmailLanding('/invite/accept','fr-CA',['one','two']),'https://synthetic.invalid')
  expect(url.searchParams.has('token')).toBe(false);expect(url.searchParams.get('locale')).toBe('fr-CA')
 })
})
