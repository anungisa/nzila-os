import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { hashInstitutionalManifest, inspectInstitutionalArchive,
  type InstitutionalManifest, type ArchivePayload } from '../institutionalArchive';

const bytes = new TextEncoder().encode('{"schema":"fixture-v1"}');
const entries: InstitutionalManifest['entries'] = [
  { path: 'handover/readme.txt', kind: 'readme', byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
  { path: 'records/decisions.json', kind: 'decision_history', byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
];
const manifest: InstitutionalManifest = {
  version: '1.0.0', institutionId: 'org-a', workbookId: 'wb-a', entries,
};
const payloads: ArchivePayload[] = entries.map(e => ({ path: e.path, bytes: bytes.slice() }));
function expected(m = manifest) {
  return { institutionId: m.institutionId, workbookId: m.workbookId, manifestHash: hashInstitutionalManifest(m),
    requiredKinds: ['readme', 'decision_history'] as const };
}

describe('OCI portable archive byte-level inspection', () => {
  it('verifies bytes against a pinned manifest without asserting restoration or authority', () => {
    expect(inspectInstitutionalArchive(manifest, payloads, expected())).toMatchObject({
      status: 'bytes_match', restorationVerified: false, exportAuthorized: false, independentlyVerified: false,
    });
  });
  it('refuses missing, extra, duplicate or modified bytes', () => {
    expect(inspectInstitutionalArchive(manifest, [], expected()).status).toBe('invalid');
    expect(inspectInstitutionalArchive(manifest, [...payloads, payloads[0]!], expected()).status).toBe('invalid');
    expect(inspectInstitutionalArchive(manifest, [{ ...payloads[0]!, bytes: new Uint8Array(bytes.length) }, payloads[1]!], expected()).status).toBe('invalid');
    expect(inspectInstitutionalArchive(manifest, [payloads[0]!, { ...payloads[1]!, path: 'extra.json' }], expected()).status).toBe('invalid');
  });
  it('refuses cross-tenant replay and a modified manifest even if matching payloads are supplied', () => {
    expect(inspectInstitutionalArchive(manifest, payloads, { ...expected(), institutionId: 'org-b' }).status).toBe('invalid');
    expect(inspectInstitutionalArchive({ ...manifest, workbookId: 'wb-b' }, payloads, expected()).status).toBe('invalid');
    expect(inspectInstitutionalArchive(manifest, payloads, { ...expected(), requiredKinds: ['evidence_index'] }).status).toBe('invalid');
  });
  it('rejects unsafe or colliding paths before any extraction', () => {
    for (const path of ['../escape.json', '/absolute.json', 'c:/escape.json', 'records/../escape.json', 'records\\escape.json', 'records/CON.json', 'records/con.json', 'records/decisions.json.', 'records//escape.json']) {
      const m = { ...manifest, entries: [{ ...entries[0]!, path }, entries[1]!] };
      expect(inspectInstitutionalArchive(m, [{ ...payloads[0]!, path }, payloads[1]!], expected(m)).status).toBe('invalid');
    }
    const m = { ...manifest, entries: [entries[0]!, { ...entries[1]!, path: entries[0]!.path }] };
    expect(inspectInstitutionalArchive(m, payloads, expected(m)).status).toBe('invalid');
  });
  it('does not accept archive content as recovered merely because the manifest is empty', () => {
    const m = { ...manifest, entries: [] };
    expect(inspectInstitutionalArchive(m, [], expected(m)).status).toBe('invalid');
  });
});
