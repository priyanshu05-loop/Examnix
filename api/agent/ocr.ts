import type { VercelRequest, VercelResponse } from "@vercel/node"
import { getEnv } from "../../server/core.js"

export const config = { api: { bodyParser: false } }
export const maxDuration = 60

const MAX_PDF_SIZE = 4.5 * 1024 * 1024

async function readPdf(req: VercelRequest): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += data.length
    if (size > MAX_PDF_SIZE) throw new Error("PDF exceeds the 4.5 MB OCR limit")
    chunks.push(data)
  }

  if (size === 0) throw new Error("No PDF was provided")
  return Buffer.concat(chunks, size)
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*")
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization")

  if (req.method === "OPTIONS") return res.status(204).end()
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" })

  const key = getEnv("MISTRAL_API_KEY")
  if (!key) return res.status(401).json({ error: "Missing MISTRAL_API_KEY" })

  let pdf: Buffer
  try {
    pdf = await readPdf(req)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const status = message.includes("4.5 MB") ? 413 : 400
    return res.status(status).json({ error: message })
  }

  try {
    const upload = new FormData()
    upload.append("purpose", "ocr")
    const pdfBytes = new Uint8Array(pdf.length)
    pdfBytes.set(pdf)
    upload.append("file", new Blob([pdfBytes.buffer], { type: "application/pdf" }), "paper.pdf")

    const fileResponse = await fetch("https://api.mistral.ai/v1/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: upload,
    })
    if (!fileResponse.ok) {
      const detail = (await fileResponse.text()).slice(0, 300)
      return res.status(502).json({ error: `Mistral upload failed: ${fileResponse.status} ${detail}` })
    }

    const uploaded = (await fileResponse.json()) as { id?: string }
    if (!uploaded.id) return res.status(502).json({ error: "Mistral upload response did not include a file ID" })

    const urlResponse = await fetch(`https://api.mistral.ai/v1/files/${encodeURIComponent(uploaded.id)}/url`, {
      headers: { Authorization: `Bearer ${key}` },
    })
    if (!urlResponse.ok) {
      const detail = (await urlResponse.text()).slice(0, 300)
      return res.status(502).json({ error: `Mistral URL fetch failed: ${urlResponse.status} ${detail}` })
    }

    const signed = (await urlResponse.json()) as { url?: string }
    if (!signed.url) return res.status(502).json({ error: "Mistral URL response did not include a URL" })

    const ocrResponse = await fetch("https://api.mistral.ai/v1/ocr", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "mistral-ocr-latest",
        document: { type: "document_url", document_name: "paper.pdf", document_url: signed.url },
      }),
    })
    if (!ocrResponse.ok) {
      const detail = (await ocrResponse.text()).slice(0, 300)
      return res.status(502).json({ error: `Mistral OCR failed: ${ocrResponse.status} ${detail}` })
    }

    const result = (await ocrResponse.json()) as { pages?: { index: number; markdown?: string }[] }
    const pages = (result.pages || [])
      .sort((a, b) => a.index - b.index)
      .map((page) => (page.markdown || "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim())
    return res.status(200).json({ pages })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return res.status(502).json({ error: message.slice(0, 500) })
  }
}
