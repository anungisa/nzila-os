import { redirect } from 'next/navigation';
import { CapabilityUnavailable } from '@/components/system/capability-unavailable';
import { requireUser, isCongressOrg } from '@/lib/api-auth-guard';
import { titled } from '@/lib/page-title';

export const generateMetadata = titled('duesAdministration');

/**
 * Admin dues routes layout — blocks congress-type organizations.
 *
 * CLC / congress orgs should not have admin access to union-level
 * dues management; they have their own dashboard at /dashboard/clc.
 *
 * Dues are administered in an external system: no overview, billing cycle, payment or report behind these pages can be read or run in this
 * release (their routes answer 501), so the layout states that for every one of them.
 */
export default async function AdminDuesLayout({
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
  return <CapabilityUnavailable locale={locale} capability="UE-FIN-DUES-ADMINISTRATION" pageTitle={locale?.startsWith('fr') ? 'Administration des cotisations' : 'Dues administration'} />;
}
