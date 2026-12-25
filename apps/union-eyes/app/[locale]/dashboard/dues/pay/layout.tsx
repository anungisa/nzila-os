import { CapabilityUnavailable } from '@/components/system/capability-unavailable';

/** Paying dues online is not part of this release: no dues transaction can be read and no checkout can be opened. */
export default async function DuesPaymentLayout({
  children: _children,
  params,
}: {
  children: React.ReactNode;
  params?: Promise<{ locale: string }>;
}) {
  const locale = (await params)?.locale;
  return <CapabilityUnavailable locale={locale} capability="UE-FIN-DUES-ADMINISTRATION" pageTitle={locale?.startsWith('fr') ? 'Paiement des cotisations' : 'Dues payment'} />;
}
