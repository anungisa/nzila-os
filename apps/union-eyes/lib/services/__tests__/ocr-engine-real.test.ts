/** Actual Tesseract WASM, bundled EN/FR models and PDF renderer. No OCR mock,
 * model download, provider credential, database or native qualification claim.
 */
import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
import { extractTextFromBytes } from '../../documents/ocr-extract'
import { syntheticOcrDocument } from '../../../tests/fixtures/ocr-documents'
import { documentOcrLanguageData } from '../../documents/ocr-language-data'

describe('actual bundled bilingual document OCR', () => {
  it.each(['en-CA', 'fr-CA'] as const)('recognizes %s raster and image-only PDF bytes with the real engine', async locale => {
    for (const scannedPdf of [false, true]) {
      const fixture = await syntheticOcrDocument(locale, scannedPdf)
      const before = createHash('sha256').update(fixture.bytes).digest('hex')
      const result = await extractTextFromBytes(fixture.bytes, fixture.mimeType, fixture.extension)
      for (const text of fixture.expected) expect(result.text.normalize('NFC')).toContain(text)
      expect(result.language).toBe('en+fr')
      expect(result.confidence).toBeGreaterThan(50)
      expect(result.metadata.languageBasis).toBe('configured_ocr_models')
      expect(createHash('sha256').update(fixture.bytes).digest('hex')).toBe(before)
    }
  }, 120_000)
  it('refuses invalid raster bytes through the actual worker without returning invented text', async () => {
    await expect(extractTextFromBytes(Buffer.from([137,80,78,71,13,10,26,10,0]), 'image/png', 'png')).rejects.toThrow()
  }, 60_000)
  it('resolves both bounded installed gzip models without a provider or writable model cache', () => {
    expect(documentOcrLanguageData().map(model => model.code)).toEqual(['eng', 'fra'])
  })
})
