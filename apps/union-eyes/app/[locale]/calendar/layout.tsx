import { titled } from '@/lib/page-title'

export const generateMetadata = titled('calendar')

export const dynamic = 'force-dynamic';

export default function CalendarLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
