import type { ReactNode } from 'react';
import { buildLocaleAlternates } from '@/lib/marketing-seo';
import { titled } from '@/lib/page-title';

export const generateMetadata = titled('pilotRequest', (locale) => ({ alternates: buildLocaleAlternates(locale, '/pilot-request') }));

export default function PilotRequestLayout({ children }: { children: ReactNode }) {
  return children;
}
