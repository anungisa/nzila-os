import { titled } from '@/lib/page-title';

export const generateMetadata = titled('memberNew');

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
