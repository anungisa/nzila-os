export const dynamic = 'force-dynamic';

import { Suspense } from 'react';
import { InboxConsole } from '@/components/inbox/inbox-console';
import { titled } from '@/lib/page-title';

export const generateMetadata = titled('inbox');

export default function InboxPage() {
  // Auth is enforced by the dashboard layout; InboxConsole's API calls also gate access.
  // Repeating requireUser() here crashes the RSC stream during client-side navigation.
  return (
    <Suspense fallback={null}>
      <InboxConsole />
    </Suspense>
  );
}
