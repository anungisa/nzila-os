/**
 * Notices whose recipient has no recorded language carry both official languages, English first. Text is plain here: the
 * transport escapes it, so a case title or a person's name can never become markup.
 */
export const bilingualLine = (english: string, french: string): string => `${english} / ${french}`;
export const bilingualText = (english: string, french: string): string => `${english}\n\n${french}`;

export function escapeNotificationHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** A record whose strings can be placed in markup: a person's name or a coworker's message is text, never HTML. */
export function escapeNotificationRecord<T extends object>(record: T): T {
  const escape = (value: unknown): unknown =>
    typeof value === 'string' ? escapeNotificationHtml(value)
      : Array.isArray(value) ? value.map(escape)
        : value && Object.getPrototypeOf(value) === Object.prototype
          ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, escape(inner)]))
          : value;
  return escape(record) as T;
}

/** The HTML part of a plain-text notice. */
export const notificationTextToHtml = (text: string): string =>
  text.split(/\n{2,}/).map(paragraph => `<p>${escapeNotificationHtml(paragraph).replace(/\n/g, '<br>')}</p>`).join('');
