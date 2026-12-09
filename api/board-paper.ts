import type { VercelRequest, VercelResponse } from "@vercel/node"
import { extractBoardPaperFromPdf, MAX_BOARD_PDF_BYTES } from "../server/boardPaperFromPdf.js"

// SEPARATE endpoint for the board-paper module only.
// The existing POST /api/paper-from-pdf endpoint is completely untouched.
export const config = { api: { bodyParser: false } }
export const maxDuration = 60

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*")
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-File-Name")
  if (req.method === "OPTIONS") return res.status(204).end()
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" })

  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of req) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += data.length
      if (size > MAX_BOARD_PDF_BYTES) return res.status(413).json({ error: "This board-paper endpoint accepts PDFs up to 4.5 MB." })
      chunks.push(data)
    }
  } catch {
    return res.status(400).json({ error: "Could not read the PDF upload." })
  }
  const pdf = Buffer.concat(chunks, size)
  if (pdf.subarray(0, 5).toString() !== "%PDF-") return res.status(400).json({ error: "The uploaded file is not a valid PDF." })
  const filename = decodeURIComponent(String(req.headers["x-file-name"] || "Board question paper.pdf")).slice(0, 180)
  const result = await extractBoardPaperFromPdf(pdf, filename)
  return res.status(result.status).json(result.json)
}
