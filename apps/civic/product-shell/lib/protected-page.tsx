import { AppChrome } from '@/components/AppChrome'
import { HelpNote } from '@/components/HelpNote'
import { PermissionDenied } from '@/components/PermissionDenied'
import { requireReadySession } from '@/lib/permissions'
import { readShellContext } from '@/lib/request-context'

export async function withProtectedPage(
  currentPath: string,
  searchParams: Promise<{ lang?: string; operator?: string }>,
  render: (ctx: Awaited<ReturnType<typeof readShellContext>> & { persona: NonNullable<Awaited<ReturnType<typeof readShellContext>>['session']['persona']> }) => React.ReactNode,
) {
  const params = await searchParams
  const ctx = await readShellContext(params)
  const ready = requireReadySession(ctx.session)
  if (!ready.allowed || !ctx.session.persona) {
    return (
      <AppChrome locale={ctx.locale} messages={ctx.messages} persona={null} currentPath={currentPath}>
        <PermissionDenied title={ctx.messages.permissionDenied} message={ctx.messages.missingOperator} />
      </AppChrome>
    )
  }
  return (
    <AppChrome
      locale={ctx.locale}
      messages={ctx.messages}
      persona={ctx.session.persona}
      currentPath={currentPath}
    >
      <HelpNote title={ctx.messages.help} body={ctx.messages.helpBody} />
      {render({ ...ctx, persona: ctx.session.persona })}
    </AppChrome>
  )
}
