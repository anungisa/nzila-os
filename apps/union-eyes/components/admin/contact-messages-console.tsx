'use client'
/** What visitors wrote through the public contact form, newest first. Platform staff answer by email, outside this screen. */
import { useCallback, useEffect, useState } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { failureLanguage, userFailureText } from '@/lib/client/api-envelope'
import { Action, useProcedureWords } from '@/components/procedure/controls'
import { screenRequest } from '@/components/procedure/confirmed-change'

const Message = z.object({
  id: z.guid(), receivedAt: z.string(), firstName: z.string(), lastName: z.string().nullable(), email: z.string(), organization: z.string().nullable(),
  role: z.string().nullable(), inquiryType: z.string().nullable(), message: z.string().nullable(), crmStatus: z.enum(['pending', 'recorded', 'failed']), retainUntil: z.string(),
})
type Message = z.infer<typeof Message>
const Page = z.object({ messages: z.array(Message), more: z.boolean() })

type Words = readonly [en: string, fr: string]
/** The choices of the public form (app/(marketing)/contact/contact-form.tsx). A value the form does not offer is shown as "Other". */
export const INQUIRIES: Readonly<Record<string, Words>> = {
  general: ['General question', 'Question générale'], demo: ['Readiness check', 'Évaluation de l’état de préparation'], pilot: ['Guided rollout', 'Déploiement accompagné'],
  pricing: ['Pricing', 'Tarification'], support: ['Technical support', 'Soutien technique'], partnership: ['Partnership', 'Partenariat'], other: ['Other', 'Autre'],
}
export const ROLES: Readonly<Record<string, Words>> = {
  steward: ['Union representative', 'Représentation syndicale'], 'business-rep': ['Business representative', 'Représentation d’affaires'], organizer: ['Organizer', 'Organisation syndicale'],
  executive: ['Union executive', 'Direction syndicale'], admin: ['Administrator', 'Administration'], other: ['Other', 'Autre'],
}
const COPY: Readonly<Record<Message['crmStatus'], Words>> = {
  recorded: ['Copied to the customer relationship service', 'Copié dans le service de gestion de la relation client'],
  pending: ['Not yet copied to the customer relationship service', 'Pas encore copié dans le service de gestion de la relation client'],
  failed: ['Not copied to the customer relationship service', 'Non copié dans le service de gestion de la relation client'],
}

export function ContactMessagesConsole() {
  const t = useProcedureWords()
  const locale = useLocale()
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async (after?: Message) => {
    setBusy(true)
    setError(null)
    try {
      const query = after ? `?${new URLSearchParams({ beforeAt: after.receivedAt, beforeId: after.id })}` : ''
      const page = Page.parse(await screenRequest(`/api/admin/contact-messages${query}`))
      setMessages((shown) => (after && shown ? [...shown, ...page.messages] : page.messages))
      setMore(page.more)
    } catch (problem) {
      setError(userFailureText(problem, t('The messages could not be loaded. Reload the page to try again.', 'Les messages n’ont pas pu être chargés. Rechargez la page pour réessayer.'), failureLanguage(locale)))
    } finally {
      setBusy(false)
    }
  }, [t, locale])
  useEffect(() => { void load() }, [load])
  const word = (words: Readonly<Record<string, Words>>, code: string | null) => { if (!code) return null; const [en, fr] = words[code] ?? words.other; return t(en, fr) }
  const date = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm">{error}</p>}
      {!messages && busy && <p role="status" className="text-sm">{t('Loading the messages…', 'Chargement des messages…')}</p>}
      {messages?.length === 0 && <p className="text-sm">{t('No message is on record.', 'Aucun message n’est enregistré.')}</p>}
      <ul className="space-y-3">
        {messages?.map((message) => (
          <li key={message.id} className="space-y-2 rounded border p-4">
            <h2 className="font-semibold">{[message.firstName, message.lastName].filter(Boolean).join(' ')}</h2>
            <p className="text-sm">{[date(message.receivedAt), message.organization, word(ROLES, message.role), word(INQUIRIES, message.inquiryType)].filter(Boolean).join(' · ')}</p>
            <p className="text-sm"><a className="underline underline-offset-2" href={`mailto:${message.email}`}>{message.email}</a></p>
            <p className="whitespace-pre-wrap break-words text-sm">{message.message || t('No text was written.', 'Aucun texte n’a été écrit.')}</p>
            <p className="text-xs">{t(...COPY[message.crmStatus])} · {t('kept until', 'conservé jusqu’au')} {new Date(message.retainUntil).toLocaleDateString(locale)}</p>
          </li>
        ))}
      </ul>
      {more && messages && <Action type="button" disabled={busy} onClick={() => void load(messages[messages.length - 1])}>{t('Show older messages', 'Afficher les messages plus anciens')}</Action>}
    </div>
  )
}
