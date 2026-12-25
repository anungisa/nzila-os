/** Create a new organization in the hierarchy. */
import { titled } from '@/lib/page-title'
import { NewOrganizationScreen } from './new-organization-screen'

export const dynamic = 'force-dynamic'
export const generateMetadata = titled('organizationNew')

export default function NewOrganizationPage() {
  return <NewOrganizationScreen />
}
