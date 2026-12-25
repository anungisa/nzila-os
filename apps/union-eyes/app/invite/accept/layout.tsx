import type { Metadata } from 'next';

// The address in the e-mail has no language, so the title says both.
export const metadata: Metadata = { title: 'Invitation à une organisation / Invitation to an organization' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
