'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { usePilotMode } from '@/contexts/pilot-mode-context'
import { mayOpenPage } from '@/lib/dashboard/page-directory'

/** The role the dashboard shell was served for: undefined outside the shell, and then nothing is offered. */
const DashboardRole = createContext<string | undefined>(undefined)

export function DashboardRoleProvider({ role, children }: { role: string; children: ReactNode }) {
  return <DashboardRole.Provider value={role}>{children}</DashboardRole.Provider>
}

export const useDashboardRole = (): string | undefined => useContext(DashboardRole)

/** Whether the viewer may open a page of the dashboard: a link to one they would be sent away from is not offered. */
export function useMayOpen(): (href: string) => boolean {
  const role = useDashboardRole()
  const { isPilotMode } = usePilotMode()
  return (href) => mayOpenPage(role, href, isPilotMode)
}

/** Shows its content only to a viewer who may open `page`. */
export function MayOpen({ page, children }: { page: string; children: ReactNode }) {
  return useMayOpen()(page) ? <>{children}</> : null
}
