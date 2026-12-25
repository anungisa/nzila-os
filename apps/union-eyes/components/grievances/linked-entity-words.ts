import { useCallback } from 'react';
import { useLocale } from 'next-intl';
import { useDocumentTagWords } from '@/components/documents/privacy-label-words';
import { useCodeLabel } from '@/lib/client/code-labels';

/**
 * What a suggested document is linked to. The service names it `<kind>:<value>`: the value of a tag or a document type is shown in the
 * reader's words, and the value of a record is its identifier, which says nothing to a person, so only the kind of record is named.
 */
export function useLinkedEntityWords(): (entity: string) => string {
  const colon = useLocale().startsWith('fr') ? '\u00a0:' : ':';
  const code = useCodeLabel();
  const tagWords = useDocumentTagWords();
  return useCallback((entity: string) => {
    const at = entity.indexOf(':');
    const kind = at === -1 ? entity : entity.slice(0, at);
    const words = code('caseRelation', kind);
    return kind === 'tag' || kind === 'type' ? `${words}${colon} ${tagWords(entity.slice(at + 1))}` : words;
  }, [code, colon, tagWords]);
}
