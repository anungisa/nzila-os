import { redirect } from 'next/navigation';
import { CapabilityUnavailable } from '@/components/system/capability-unavailable';
import { requireUser, isCongressOrg } from '@/lib/api-auth-guard';

/**
 * Financial routes layout — blocks congress-type organizations.
 *
 * CLC / congress orgs should not see individual union financial data;
 * they have their own dashboard at /dashboard/clc.
 *
 * Every figure of this screen comes from finance and dues persistence, which this release does not contain (its four reads answer 501):
 * the layout says so instead of drawing a dashboard with nothing in it.
 */
export default async function FinancialLayout({
  children: _children,
  params,
}: {
  children: React.ReactNode;
  params?: Promise<{ locale: string }>;
}) {
  const user = await requireUser();
  if (await isCongressOrg(user.organizationId)) {
    redirect('/dashboard/clc');
  }
  const locale = (await params)?.locale;
  return <CapabilityUnavailable capability="UE-FIN-DUES-ADMINISTRATION" locale={locale} pageTitle={locale?.startsWith('fr') ? 'Gestion financière' : 'Financial management'} />;
}
