import type { PanelScreen } from '../../../shared/auth'

/** Hash routes for the account pages, so they have their own address and Back works. */
export const ACCOUNT_HASH: Record<'sign-in' | 'register', string> = { 'sign-in': '#sign-in', register: '#join' }

export function screenFromHash(hash: string): PanelScreen | null {
  if (hash === '#sign-in') return 'sign-in'
  if (hash === '#join') return 'register'
  return null
}
