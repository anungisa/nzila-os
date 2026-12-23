/**
 * Notices whose recipient has no recorded language carry both official languages, English first. Text is plain here: the
 * transport escapes it, so a case title or a person's name can never become markup.
 */
export const bilingualLine = (english: string, french: string): string => `${english} / ${french}`;
export const bilingualText = (english: string, french: string): string => `${english}\n\n${french}`;

export function escapeNotificationHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The HTML part of a plain-text notice. */
export const notificationTextToHtml = (text: string): string =>
  text.split(/\n{2,}/).map(paragraph => `<p>${escapeNotificationHtml(paragraph).replace(/\n/g, '<br>')}</p>`).join('');
