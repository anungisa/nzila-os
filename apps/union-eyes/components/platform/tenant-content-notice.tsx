import { getTranslations } from 'next-intl/server';

/** Says, on a platform screen, why it carries no member, case or agreement figures: they are the unions' own records. */
export async function TenantContentNotice() {
  const t = await getTranslations('platformTenantContent');
  return (
    <div role="note" className="rounded-md border border-slate-300 bg-slate-50 p-4 text-sm text-slate-900">
      <p className="font-medium">{t('title')}</p>
      <p className="mt-1">{t('body')}</p>
    </div>
  );
}
