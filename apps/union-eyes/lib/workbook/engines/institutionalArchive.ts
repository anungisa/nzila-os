/**
 * CE-08 — byte-level portable archive inspection. No file extraction, export,
 * decryption, source authentication, semantic verification or recovery claim.
 * Expected scope/checkpoint/coverage must come from independent trusted custody.
 */
import { createHash } from 'node:crypto';

export const INSTITUTIONAL_MANIFEST_VERSION = '1.0.0';
export type ArtifactKind = 'readme' | 'decision_history' | 'evidence_index' | 'dependency_map' | 'exercise_records' | 'stabilization_records' | 'governing_instruments';
const KINDS: readonly ArtifactKind[] = ['readme', 'decision_history', 'evidence_index', 'dependency_map', 'exercise_records', 'stabilization_records', 'governing_instruments'];
export interface ManifestEntry {
  readonly path: string;
  readonly kind: ArtifactKind;
  readonly byteLength: number;
  readonly sha256: string;
}
export interface InstitutionalManifest {
  readonly version: typeof INSTITUTIONAL_MANIFEST_VERSION;
  readonly institutionId: string;
  readonly workbookId: string;
  readonly entries: readonly ManifestEntry[];
}
export interface ArchivePayload {
  readonly path: string;
  readonly bytes: Uint8Array;
}
export interface ExpectedArchive {
  readonly institutionId: string;
  readonly workbookId: string;
  readonly manifestHash: string;
  readonly requiredKinds: readonly ArtifactKind[];
}
export type ArchiveInspection =
  | { readonly status: 'invalid'; readonly reason: 'invalid_manifest' | 'invalid_checkpoint' | 'checkpoint_mismatch' | 'coverage_gap' | 'invalid_payload' | 'byte_mismatch';
      readonly restorationVerified: false; readonly exportAuthorized: false; readonly independentlyVerified: false }
  | { readonly status: 'bytes_match'; readonly manifestHash: string; readonly artifactCount: number; readonly totalBytes: number;
      readonly restorationVerified: false; readonly exportAuthorized: false; readonly independentlyVerified: false };

const MAX_ENTRIES = 500;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

function exact(value: unknown, keys: readonly string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function ref(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}
function hash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
function safePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 240) return false;
  const segments = value.split('/');
  return segments.every(segment =>
    /^[a-z0-9][a-z0-9._-]{0,63}$/.test(segment) && !segment.endsWith('.') &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/.test(segment));
}

export function hashInstitutionalManifest(manifest: InstitutionalManifest): string {
  return createHash('sha256').update(JSON.stringify([
    INSTITUTIONAL_MANIFEST_VERSION, 'manifest', manifest.version, manifest.institutionId, manifest.workbookId,
    manifest.entries.map(e => [e.path, e.kind, e.byteLength, e.sha256]),
  ])).digest('hex');
}

export function inspectInstitutionalArchive(
  manifest: InstitutionalManifest, payloads: readonly ArchivePayload[], expected: ExpectedArchive,
): ArchiveInspection {
  const refuse = (reason: Extract<ArchiveInspection, { status: 'invalid' }>['reason']): ArchiveInspection =>
    Object.freeze({ status: 'invalid', reason, restorationVerified: false, exportAuthorized: false, independentlyVerified: false });

  if (!exact(expected, ['institutionId', 'workbookId', 'manifestHash', 'requiredKinds']) ||
      !ref(expected.institutionId) || !ref(expected.workbookId) || !hash(expected.manifestHash) ||
      !Array.isArray(expected.requiredKinds) || expected.requiredKinds.length === 0 ||
      ![...expected.requiredKinds].every(k => KINDS.includes(k)) ||
      new Set(expected.requiredKinds).size !== expected.requiredKinds.length) return refuse('invalid_checkpoint');

  if (!exact(manifest, ['version', 'institutionId', 'workbookId', 'entries']) ||
      manifest.version !== INSTITUTIONAL_MANIFEST_VERSION || !ref(manifest.institutionId) || !ref(manifest.workbookId) ||
      !Array.isArray(manifest.entries) || manifest.entries.length === 0 || manifest.entries.length > MAX_ENTRIES) {
    return refuse('invalid_manifest');
  }

  const entries = new Map<string, ManifestEntry>();
  let totalBytes = 0;
  for (const entry of manifest.entries as readonly ManifestEntry[]) {
    if (!exact(entry, ['path', 'kind', 'byteLength', 'sha256']) ||
        !safePath(entry.path) || entries.has(entry.path) || !KINDS.includes(entry.kind) ||
        !Number.isSafeInteger(entry.byteLength) || entry.byteLength <= 0 ||
        entry.byteLength > MAX_ENTRY_BYTES || !hash(entry.sha256)) return refuse('invalid_manifest');
    totalBytes += entry.byteLength;
    if (totalBytes > MAX_TOTAL_BYTES) return refuse('invalid_manifest');
    entries.set(entry.path, entry);
  }
  // Reject file/directory conflicts on portable filesystems.
  for (const path of entries.keys()) {
    const segments = path.split('/');
    for (let i = 1; i < segments.length; i++) {
      if (entries.has(segments.slice(0, i).join('/'))) return refuse('invalid_manifest');
    }
  }

  const manifestHash = hashInstitutionalManifest(manifest);
  if (manifest.institutionId !== expected.institutionId || manifest.workbookId !== expected.workbookId ||
      manifestHash !== expected.manifestHash) return refuse('checkpoint_mismatch');
  const presentKinds = new Set([...entries.values()].map(e => e.kind));
  if (expected.requiredKinds.some(k => !presentKinds.has(k))) return refuse('coverage_gap');

  if (!Array.isArray(payloads) || payloads.length !== entries.size) return refuse('invalid_payload');
  const seen = new Set<string>();
  for (const payload of payloads as readonly ArchivePayload[]) {
    if (!exact(payload, ['path', 'bytes']) || !safePath(payload.path) ||
        !entries.has(payload.path) || seen.has(payload.path) || !(payload.bytes instanceof Uint8Array)) {
      return refuse('invalid_payload');
    }
    const entry = entries.get(payload.path)!;
    if (payload.bytes.byteLength !== entry.byteLength ||
        createHash('sha256').update(payload.bytes).digest('hex') !== entry.sha256) return refuse('byte_mismatch');
    seen.add(payload.path);
  }
  return Object.freeze({ status: 'bytes_match', manifestHash, artifactCount: entries.size, totalBytes,
    restorationVerified: false, exportAuthorized: false, independentlyVerified: false });
}
