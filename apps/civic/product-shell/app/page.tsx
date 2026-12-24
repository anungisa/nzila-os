import { AppChrome } from '@/components/AppChrome'
import { HelpNote } from '@/components/HelpNote'
import { CIVIC_PERSONAS } from '@/lib/personas'
import { readShellContext } from '@/lib/request-context'

export default async function EntryPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; denied?: string }>
}) {
  const params = await searchParams
  const { locale, messages, session } = await readShellContext(params)
  return (
    <AppChrome locale={locale} messages={messages} persona={session.persona} currentPath="/">
      <h1>{messages.choosePersona}</h1>
      <p>{messages.choosePersonaLead}</p>
      {params.denied ? <p className="deny">{messages.permissionDenied}</p> : null}
      <HelpNote title={messages.help} body={messages.helpBody} />
      <div className="grid">
        {CIVIC_PERSONAS.map((persona) => (
          <form key={persona.id} action="/session" method="post" className="panel">
            <input type="hidden" name="intent" value="operator" />
            <input type="hidden" name="personaId" value={persona.id} />
            <h2>
              {persona.id} · {messages.personas[persona.id]}
            </h2>
            <p className="muted">{locale === 'fr-CA' ? persona.homeFocusFr : persona.homeFocusEn}</p>
            <button type="submit">{messages.continueOnboarding}</button>
          </form>
        ))}
      </div>
    </AppChrome>
  )
}
