/** High contrast synthetic raster inputs. A scanned PDF embeds only the PNG;
 * it has no text layer that could let a parser stand in for real recognition.
 */
import PDFDocument from 'pdfkit'
import { PDFParse } from 'pdf-parse'

export const OCR_SYNTHETIC_TEXT = {
  'en-CA': ['SYNTHETIC DOCUMENT ONLY', 'Review of the training case', 'No personal information'],
  'fr-CA': ['Document synthétique seulement', 'Demande de révision du dossier', 'Aucun renseignement personnel'],
} as const
async function pdf(write: (doc: PDFKit.PDFDocument) => void) {
  const doc = new PDFDocument({ size: 'A4', margin: 36 }), chunks: Buffer[] = []
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (bytes: Buffer) => chunks.push(bytes))
    doc.once('end', () => resolve(Buffer.concat(chunks)))
    doc.once('error', reject)
  })
  write(doc); doc.end()
  return done
}
export async function syntheticOcrDocument(locale: keyof typeof OCR_SYNTHETIC_TEXT, scannedPdf = false, extra: readonly string[] = []) {
  const lines = OCR_SYNTHETIC_TEXT[locale]
  const source = await pdf(doc => {
    doc.font('Helvetica').fontSize(24)
    for (const line of lines) { doc.text(line); doc.moveDown(0.6) }
    doc.fontSize(10)
    for (const line of extra) doc.text(line)
  })
  const parser = new PDFParse({ data: new Uint8Array(source) })
  let png: Buffer
  try {
    const rendered = await parser.getScreenshot({ partial: [1], desiredWidth: 1800, imageBuffer: true, imageDataUrl: false })
    const page = rendered.pages.find(item => item.pageNumber === 1)
    if (!page?.data.byteLength) throw Error('SYNTHETIC_OCR_RASTER_REQUIRED')
    png = Buffer.from(page.data)
  } finally { await parser.destroy() }
  if (!scannedPdf) return { bytes: png, mimeType: 'image/png', extension: 'png', expected: lines }
  const bytes = await pdf(doc => { doc.image(png, 0, 0, { width: 595.28 }) })
  const check = new PDFParse({ data: new Uint8Array(bytes) })
  try {
    const extracted = await check.getText()
    if (extracted.pages.length !== 1 || extracted.pages.some(page => page.text.trim()))
      throw Error('SYNTHETIC_SCANNED_PDF_MUST_HAVE_NO_TEXT_LAYER')
  } finally { await check.destroy() }
  return { bytes, mimeType: 'application/pdf', extension: 'pdf', expected: lines }
}
