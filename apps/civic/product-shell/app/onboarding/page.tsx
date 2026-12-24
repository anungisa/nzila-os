import { AppChrome } from '@/components/AppChrome'
import { HelpNote } from '@/components/HelpNote'
import { PermissionDenied } from '@/components/PermissionDenied'
import { personaById } from '@/lib/personas'
import { requireReadySession } from '@/lib/permissions'
import { readShellContext } from '@/lib/request-context'

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ persona?: string; lang?: string; operator?: string }>
}) {
  const params = await searchParams
  const context = await readShellContext(params)
  const persona = personaById(params.persona ?? '') ?? context.session.persona
  const ready = requireReadySession(
    persona ? { status: 'ready', persona } : context.session,
  )
  if (!ready.allowed || !persona) {
    return (
      <AppChrome
        locale={context.locale}
        messages={context.messages}
        persona={null}
        currentPath="/onboarding"
      >
        <PermissionDenied
          title={context.messages.permissionDenied}
          message={context.messages.missingOperator}
        />
      </AppChrome>
    )
  }
  const focus = context.locale === 'fr-CA' ? persona.homeFocusFr : persona.homeFocusEn
  const cannot = context.locale === 'fr-CA' ? persona.cannotFr : persona.cannotEn
  const onboarding = context.locale === 'fr-CA' ? persona.onboardingFr : persona.onboardingEn
  return (
    <AppChrome
      locale={context.locale}
      messages={context.messages}
      persona={persona}
      currentPath="/onboarding"
    >
      <h1>
        {context.messages.onboardingTitle}: {context.messages.personas[persona.id]}
      </h1>
      <p>{context.messages.onboardingLead}</p>
      <HelpNote title={context.messages.help} body={onboarding} />
      <section className="panel">
        <p>{focus}</p>
        <p>
          <strong>{context.messages.cannot}:</strong> {cannot}
        </p>
        <p>
          <strong>{context.messages.mandate}:</strong>{' '}
          {persona.mandateId ?? context.messages.noMandate}
        </p>
      </section>
      <form action="/session" method="post">
        <input type="hidden" name="intent" value="onboarded" />
        <button type="submit">{context.messages.enterWorkspace}</button>
      </form>
    </AppChrome>
  )
}
