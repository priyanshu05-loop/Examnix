// "Clean PDF for Gemini" — turns a scanned / printed-to-PDF paper into upright, sharper,
// watermark-faded pages so the Gem's vision OCR reads fractions and symbols correctly.
// Runs fully in the browser: pdf.js renders, canvas rotates/cleans, a tiny writer builds the PDF.

import { loadPdfFromBuffer } from "./pdf"

export type Rotation = 0 | 90 | 180 | 270

export interface CleanOptions {
  rotation: Rotation
  fadeWatermark: boolean
}

/** Long side of each rendered page in pixels — close to typical scan resolution. */
const TARGET_LONG_SIDE = 3000
const ANALYSIS_LONG_SIDE = 500

// pdf.js document type is loosely typed in this codebase (see pdf.ts)
type PdfDoc = Awaited<ReturnType<typeof loadPdfFromBuffer>>

async function renderPage(doc: PdfDoc, pageNum: number, longSide: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNum)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: longSide / Math.max(base.width, base.height) })
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport } as never).promise
  return canvas
}

function rotateCanvas(src: HTMLCanvasElement, rotation: Rotation): HTMLCanvasElement {
  if (rotation === 0) return src
  const out = document.createElement("canvas")
  const swap = rotation === 90 || rotation === 270
  out.width = swap ? src.height : src.width
  out.height = swap ? src.width : src.height
  const ctx = out.getContext("2d")!
  ctx.translate(out.width / 2, out.height / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(src, -src.width / 2, -src.height / 2)
  return out
}

const luminance = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b

/**
 * Remove pale watermarks / page tint without touching real ink.
 * Measured on printed-to-PDF scans: text anti-aliasing is NEUTRAL grey (r≈g≈b) even when light,
 * while watermark text is PALE BLUE (b > r, luminance 180–240). Diagram strokes are strong blue
 * (luminance ~110) and stay. Thin strokes such as a superscript minus therefore survive.
 */
function fadeWatermark(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2]
    const lum = luminance(r, g, b)
    const blueTint = b - r
    const paleBackground = lum >= 232
    const paleWatermark = lum > 178 && blueTint >= 10
    if (paleBackground || paleWatermark) {
      d[i] = d[i + 1] = d[i + 2] = 255
      continue
    }
    // gentle contrast boost so thin ink strokes get bolder for OCR
    const k = lum > 150 ? 0.78 : 0.88
    d[i] = r * k
    d[i + 1] = g * k
    d[i + 2] = b * k
  }
  ctx.putImageData(img, 0, 0)
}

/**
 * Guess how far to rotate a page so its text lines run left-to-right.
 * Horizontal text gives a "striped" row profile; sideways text gives a striped column profile.
 * For sideways pages the side where lines start (the aligned left margin) tells the direction.
 */
export function detectRotation(canvas: HTMLCanvasElement): Rotation {
  const scale = ANALYSIS_LONG_SIDE / Math.max(canvas.width, canvas.height)
  const w = Math.max(1, Math.round(canvas.width * scale))
  const h = Math.max(1, Math.round(canvas.height * scale))
  const small = document.createElement("canvas")
  small.width = w
  small.height = h
  const ctx = small.getContext("2d")!
  ctx.drawImage(canvas, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h).data
  const ink = new Uint8Array(w * h)
  for (let p = 0, i = 0; p < w * h; p++, i += 4) ink[p] = luminance(d[i], d[i + 1], d[i + 2]) < 100 ? 1 : 0

  const rows = new Float64Array(h)
  const cols = new Float64Array(w)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink[y * w + x]) { rows[y]++; cols[x]++ }
  const stripe = (profile: Float64Array) => {
    let total = 0, jumps = 0
    for (let i = 0; i < profile.length; i++) {
      total += profile[i]
      if (i) jumps += Math.abs(profile[i] - profile[i - 1])
    }
    return total ? jumps / total : 0
  }
  if (stripe(cols) <= stripe(rows) * 1.15) return 0 // already horizontal (upside-down pages are rare)

  // Sideways. Lines are vertical: find where each inked column starts and ends.
  const starts: number[] = []
  const ends: number[] = []
  for (let x = 0; x < w; x++) {
    if (cols[x] < 3) continue
    let top = -1, bottom = -1
    for (let y = 0; y < h; y++) if (ink[y * w + x]) { top = y; break }
    for (let y = h - 1; y >= 0; y--) if (ink[y * w + x]) { bottom = y; break }
    if (top >= 0) { starts.push(top); ends.push(bottom) }
  }
  const spread = (values: number[]) => {
    if (values.length < 2) return Infinity
    const sorted = [...values].sort((a, b) => a - b)
    // inter-quartile range is robust to headings / short lines
    return sorted[Math.floor(sorted.length * 0.75)] - sorted[Math.floor(sorted.length * 0.25)]
  }
  // Lines aligned at the bottom → text reads bottom-to-top → rotate 90° clockwise.
  return spread(ends) < spread(starts) ? 90 : 270
}

export async function openPdf(file: Blob) {
  return loadPdfFromBuffer(await file.arrayBuffer())
}

/** Auto-detect rotation from page 1 (pages of one paper share orientation). */
export async function suggestRotation(doc: PdfDoc): Promise<Rotation> {
  return detectRotation(await renderPage(doc, 1, 1200))
}

/** One cleaned page as a canvas — used for the preview and for the final PDF. */
export async function cleanPage(doc: PdfDoc, pageNum: number, opts: CleanOptions, longSide = TARGET_LONG_SIDE) {
  const rotated = rotateCanvas(await renderPage(doc, pageNum, longSide), opts.rotation)
  if (opts.fadeWatermark) fadeWatermark(rotated)
  return rotated
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.9): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error("Could not encode page image"))
      resolve(new Uint8Array(await blob.arrayBuffer()))
    }, "image/jpeg", quality),
  )
}

/** Minimal PDF writer: one full-page JPEG per page (DCTDecode), A4 width. */
function buildImagePdf(pages: { jpeg: Uint8Array; width: number; height: number }[]): Blob {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === "string" ? enc.encode(chunk) : chunk
    parts.push(bytes)
    length += bytes.length
  }
  const startObj = (n: number) => { offsets[n] = length; push(`${n} 0 obj\n`) }

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")
  const pageIds = pages.map((_, i) => 3 + i * 3)
  startObj(1); push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
  startObj(2); push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>\nendobj\n`)

  pages.forEach((p, i) => {
    const pageId = pageIds[i], imgId = pageId + 1, contentId = pageId + 2
    const pw = 595.28
    const ph = +(pw * (p.height / p.width)).toFixed(2)
    startObj(pageId)
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`)
    startObj(imgId)
    push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`)
    push(p.jpeg)
    push("\nendstream\nendobj\n")
    const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`
    startObj(contentId)
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`)
  })

  const objectCount = 2 + pages.length * 3
  const xrefAt = length
  let xref = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`
  for (let n = 1; n <= objectCount; n++) xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`
  push(xref)
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`)
  return new Blob(parts as BlobPart[], { type: "application/pdf" })
}

/** Clean every page and return a new PDF ready to upload to the Gem. */
export async function buildCleanPdf(
  doc: PdfDoc,
  opts: CleanOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const total = doc.numPages
  const pages: { jpeg: Uint8Array; width: number; height: number }[] = []
  for (let n = 1; n <= total; n++) {
    const canvas = await cleanPage(doc, n, opts)
    pages.push({ jpeg: await canvasToJpeg(canvas), width: canvas.width, height: canvas.height })
    canvas.width = canvas.height = 0 // free memory early
    onProgress?.(n, total)
  }
  return buildImagePdf(pages)
}
