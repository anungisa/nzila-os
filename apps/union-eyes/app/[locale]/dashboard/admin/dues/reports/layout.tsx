import { titled } from '@/lib/page-title';

export const generateMetadata = titled('duesReports');

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
