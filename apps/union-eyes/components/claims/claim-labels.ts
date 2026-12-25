'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { codeKey, codeWords } from '@/lib/client/code-labels';

/** `grievance_pay` -> `grievancePay`, matching the `claimTypes` message keys. */
export const claimLabelKey = codeKey;

/** The database calls the highest priority `critical`; the messages call it `urgent`. */
const PRIORITY_KEYS: Record<string, string> = { critical: 'urgent' };

/** What a case's type, status and priority are called in the language of the page; a value the messages do not know is put in words, never printed as the identifier. */
export function useClaimLabels() {
  const types = useTranslations('claimTypes');
  const priorities = useTranslations('priority');
  const statuses = useTranslations('status');

  return useMemo(() => ({
    typeLabel: (value: string) => {
      const key = claimLabelKey(value);
      return value && types.has(key) ? types(key) : codeWords(value);
    },
    // Case statuses (under_review, pending_documentation ...) are worded under claimTypes; the shared status vocabulary comes second.
    statusLabel: (value: string) => {
      const key = claimLabelKey(value);
      if (types.has(key)) return types(key);
      return statuses.has(key) ? statuses(key) : codeWords(value);
    },
    priorityLabel: (value: string) => {
      const key = PRIORITY_KEYS[value] ?? value;
      return priorities.has(key) ? priorities(key) : codeWords(value);
    },
  }), [types, priorities, statuses]);
}
