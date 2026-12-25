import { titled } from '@/lib/page-title';

export const generateMetadata = titled('member');

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
