import type { CivicPersonaId } from './personas'

export const CIVIC_NAV_IDS = [
  'questions',
  'evidence',
  'reviews',
  'decisions',
  'continuity',
  'reports',
  'settings',
] as const

export type CivicNavId = (typeof CIVIC_NAV_IDS)[number]

export type CivicNavItem = {
  id: CivicNavId
  href: string
}

export const CIVIC_NAV_ITEMS: readonly CivicNavItem[] = [
  { id: 'questions', href: '/questions' },
  { id: 'evidence', href: '/evidence' },
  { id: 'reviews', href: '/reviews' },
  { id: 'decisions', href: '/decisions' },
  { id: 'continuity', href: '/continuity' },
  { id: 'reports', href: '/reports' },
  { id: 'settings', href: '/settings' },
]

export const CIVIC_SHELL_ROUTES = [
  '/',
  '/onboarding',
  '/home',
  '/questions',
  '/questions/SYN-Q-P01-EXT',
  '/evidence',
  '/evidence/SYN-SRC-P01-APPR',
  '/reviews',
  '/decisions',
  '/decisions/SYN-DEC-P01-DRAFT',
  '/continuity',
  '/reports',
  '/settings',
  '/settings/configuration',
  '/settings/portability',
] as const

export function navItemsForPersona(_personaId: CivicPersonaId): readonly CivicNavItem[] {
  return CIVIC_NAV_ITEMS
}

export function isCivicShellRoute(pathname: string): boolean {
  return (CIVIC_SHELL_ROUTES as readonly string[]).includes(pathname)
}
