import { titled } from '@/lib/page-title';

export const generateMetadata = titled('financeAllocation');

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
