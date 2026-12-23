import { useSyncExternalStore } from 'react'

const never = () => () => {}

/**
 * False in the server's HTML and until React has attached its handlers. A form submitted before that is a native
 * navigation: the page reloads, loses what was typed, and drops the invitation or reset token from its address.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(never, () => true, () => false)
}
