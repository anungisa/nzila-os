import { titled } from '@/lib/page-title';

export { default } from '../../pilot-request/page';
export const dynamic = 'force-dynamic';
// The layout beside pilot-request does not cover this address, so it gives its own title.
export const generateMetadata = titled('pilotApply');
