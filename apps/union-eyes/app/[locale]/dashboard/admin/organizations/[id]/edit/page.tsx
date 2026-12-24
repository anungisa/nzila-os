/** Update an organization's details and settings. */
import { titled } from '@/lib/page-title'
import { EditOrganizationScreen } from './edit-organization-screen'

export const dynamic = 'force-dynamic'
export const generateMetadata = titled('organizationEdit')

export default function EditOrganizationPage() {
  return <EditOrganizationScreen />
}
