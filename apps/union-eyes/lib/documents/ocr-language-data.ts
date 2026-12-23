/** Server-side models are ordinary, lockfile-pinned runtime dependencies.
 * Stage only their fixed gzip bytes for the worker: no CDN lookup or writable
 * cwd cache participates in document processing.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// webpack follows an imported `createRequire` and then tries to parse the gzip
// models as JavaScript modules. Resolve through Node itself so the installed
// packages stay runtime files, which the standalone copier ships and verifies.
const require = process.getBuiltinModule('node:module').createRequire(import.meta.url)
export const DOCUMENT_OCR_MODELS = ['eng', 'fra'] as const
export const DOCUMENT_OCR_LANGUAGE = 'en+fr'
export function documentOcrLanguageData() {
  const paths = [
    require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
    require.resolve('@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz'),
  ]
  return DOCUMENT_OCR_MODELS.map((code, index) => {
    const data = readFileSync(paths[index])
    if (data.length < 1024 || data.length > 16 * 1024 * 1024 || data[0] !== 31 || data[1] !== 139)
      throw Error('DOCUMENT_OCR_BUNDLED_MODEL_UNAVAILABLE')
    return { code, data: new Uint8Array(data) }
  })
}

/** Tesseract7's Lang[] initialization mishandles binary data. Its supported
 * string + local langPath API reads these two owned temporary gzip assets.
 * Only public model data is written; source documents never enter this path.
 */
export async function withDocumentOcrModels<T>(recognize: (languagePath: string) => Promise<T>): Promise<T> {
  const models = documentOcrLanguageData()
  const directory = mkdtempSync(path.join(tmpdir(), 'ue-document-ocr-models-'))
  try {
    for (const model of models) writeFileSync(path.join(directory, model.code + '.traineddata.gz'), model.data, { flag: 'wx', mode: 0o600 })
    return await recognize(directory)
  } finally { rmSync(directory, { recursive: true }) }
}
