/**
 * The two labels that mark privileged material. Their class (`privileged`, lib/authority/document-class.ts) opens only to
 * a holder of independently granted privileged access, never to the uploader or a representative by role.
 *
 * Such access is decided on a case. A document filed under no case has nobody who could ever hold it, so storing it under
 * one of these labels would put it out of everyone's reach: the label is refused there, and the uploader is pointed to
 * `lro_confidential`, which outside a case opens to the uploader alone.
 */
export const PRIVILEGED_DOCUMENT_LABELS = ['privileged', 'highly_sensitive'] as const;

export function isPrivilegedLabel(label: string | null | undefined): boolean {
  return (PRIVILEGED_DOCUMENT_LABELS as readonly string[]).includes(label ?? '');
}

export const PRIVILEGED_LABEL_NEEDS_CASE =
  'A privileged or highly sensitive document must be filed on the case it belongs to. Outside a case nobody could open it. To keep it to yourself, choose the representative confidential label.';
