import { titled } from '@/lib/page-title';

export const generateMetadata = titled('organizations');

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
