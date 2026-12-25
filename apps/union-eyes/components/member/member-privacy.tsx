import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { MayOpen } from '@/components/dashboard/dashboard-role';
import { PrivacySelfService } from '@/components/privacy/privacy-self-service';

export async function MemberPrivacy({ initialThreadId }: { initialThreadId?: string } = {}) {
  const t = await getTranslations('memberPrivacy');
  const locale = await getLocale();
  return (
    <div className="flex flex-col gap-6 p-4 md:p-6" data-testid="member-privacy">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('description')}</p>
      </div>

      <section aria-labelledby="privacy-access" className="rounded-lg border p-4">
        <h2 id="privacy-access" className="mb-2 text-lg font-semibold">{t('accessTitle')}</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>{t('accessYou')}</li>
          <li>{t('accessRepresentatives')}</li>
          <li>{t('accessNotMembers')}</li>
        </ul>
      </section>

      <section aria-labelledby="privacy-yours" className="rounded-lg border p-4">
        <h2 id="privacy-yours" className="mb-2 text-lg font-semibold">{t('yoursTitle')}</h2>
        <p className="text-sm">{t('yoursBody')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href={`/${locale}/dashboard/profile`} className="rounded-md border px-3 py-2 text-sm font-medium">{t('viewProfile')}</Link>
          <MayOpen page="/dashboard/preferences">
            <Link href={`/${locale}/dashboard/preferences`} className="rounded-md border px-3 py-2 text-sm font-medium">{t('viewPreferences')}</Link>
          </MayOpen>
          <MayOpen page="/dashboard/settings/communications">
            <Link href={`/${locale}/dashboard/settings/communications`} className="rounded-md border px-3 py-2 text-sm font-medium">{t('viewPreferences')}</Link>
          </MayOpen>
        </div>
      </section>

      <section aria-labelledby="privacy-equity" className="rounded-lg border p-4">
        <h2 id="privacy-equity" className="mb-2 text-lg font-semibold">{locale.startsWith('fr') ? 'Renseignements volontaires sur l’équité' : 'Voluntary equity information'}</h2>
        <p className="text-sm">{locale.startsWith('fr')
          ? 'Vous pouvez choisir de déclarer votre identité pour aider votre syndicat à suivre l’équité, la consulter ou retirer votre accord en tout temps.'
          : 'You may choose to share how you identify to help your union follow equity, read what you shared, or withdraw at any time.'}</p>
        <Link href={`/${locale}/dashboard/privacy/equity`} className="mt-3 inline-block rounded-md border px-3 py-2 text-sm font-medium">{locale.startsWith('fr') ? 'Ouvrir mes renseignements sur l’équité' : 'Open my equity information'}</Link>
      </section>

      <section aria-labelledby="privacy-requests" className="rounded-lg border p-4">
        <h2 id="privacy-requests" className="mb-2 text-lg font-semibold">{t('requestsTitle')}</h2>
        <PrivacySelfService initialThreadId={initialThreadId} />
      </section>
    </div>
  );
}
