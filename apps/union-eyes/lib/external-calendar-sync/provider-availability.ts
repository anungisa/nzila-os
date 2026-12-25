import type { NextResponse } from 'next/server';
import { ErrorCode, standardErrorResponse } from '@/lib/api/standardized-responses';
import type { CalendarOAuthProvider } from './oauth-state';

const CLIENT: Record<CalendarOAuthProvider, readonly [id: string | undefined, secret: string | undefined, redirect: string | undefined]> = {
  get google() {
    return [process.env.GOOGLE_CALENDAR_CLIENT_ID, process.env.GOOGLE_CALENDAR_CLIENT_SECRET, process.env.GOOGLE_CALENDAR_REDIRECT_URI] as const;
  },
  get microsoft() {
    return [process.env.MICROSOFT_CALENDAR_CLIENT_ID, process.env.MICROSOFT_CALENDAR_CLIENT_SECRET, process.env.MICROSOFT_CALENDAR_REDIRECT_URI] as const;
  },
};

/** A connection can start only with the provider's client, its registered return address, and a key that signs the request state. */
export function calendarProviderConfigured(provider: CalendarOAuthProvider): boolean {
  const [id, secret, redirect] = CLIENT[provider];
  const signed = Boolean(process.env.CALENDAR_OAUTH_STATE_SECRET || process.env.CALENDAR_TOKEN_ENCRYPTION_KEY);
  // Outside production the provider module falls back to a localhost return address.
  return Boolean(id && secret && signed && (redirect || process.env.NODE_ENV !== 'production'));
}

/** The answer when this deployment has no connection to the provider: an unavailable integration, not a fault. */
export function calendarProviderUnavailable(provider: CalendarOAuthProvider): NextResponse | null {
  if (calendarProviderConfigured(provider)) return null;
  const name = provider === 'google' ? 'Google Calendar' : 'Microsoft calendar';
  return standardErrorResponse(ErrorCode.SERVICE_UNAVAILABLE, `${name} integration is not configured`);
}
