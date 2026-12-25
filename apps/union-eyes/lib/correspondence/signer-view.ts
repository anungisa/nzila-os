/** GET /api/correspondence/signatures also states the name and the titles the signer has on record: what a new signature may carry. */
import { envelopeData, isRecord } from '@/lib/client/api-envelope';

export interface SignerOnRecord {
  name: string;
  titles: string[];
}

export function readSignerOnRecord(body: unknown): SignerOnRecord | null {
  const { signer } = envelopeData(body);
  if (!isRecord(signer) || typeof signer.name !== 'string' || !Array.isArray(signer.titles)) return null;
  return { name: signer.name, titles: signer.titles.filter((title): title is string => typeof title === 'string') };
}
