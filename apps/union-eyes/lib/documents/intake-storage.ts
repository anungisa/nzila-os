/**
 * The production storage behind the intake lifecycle: the application's own blob container, addressed only by the
 * exact keys the server issued. The upload is scanned for malware before it is written (putBlob).
 */
import { putBlob, deleteBlob, readBlobBounded } from '@/lib/blob-client';
import type { IntakeStorage } from '@/lib/documents/intake-lifecycle';
import {documentCopyCustodyEnabled,documentProviderReceiptSchema} from './provider-copy-contract';

const DOCUMENT_BLOB_CONTAINER = process.env.AZURE_BLOB_CONTAINER ?? 'union-eyes';

export const blobIntakeStorage: IntakeStorage = {
  async put(key, bytes, contentType) {
    // An issued intake key is immutable: even a repeated server write cannot replace bytes already scanned for it.
    const confirmed=documentCopyCustodyEnabled();
    const stored = await putBlob(key, bytes, { contentType, createOnly: true,...(confirmed?{confirmVersion:true}:{}) });
    // The store must have used the key we issued; anything else is not the identity the intake row records.
    if (stored.pathname !== key) {
      await deleteBlob(stored.pathname).catch(() => undefined);
      throw new Error('The stored object does not carry the issued key');
    }
    if(confirmed)return documentProviderReceiptSchema.parse(stored.providerReceipt);
  },
  // Bounded: the stored size is checked before the download, and an object over the recorded size is refused.
  read: (key, maxBytes) => readBlobBounded(key, maxBytes, DOCUMENT_BLOB_CONTAINER),
  remove: (key) => {
    if(documentCopyCustodyEnabled())return import('./provider-copy-cleanup').then(m=>m.cleanupCapturedIntakeObject(key));
    return deleteBlob(key);
  },
};
