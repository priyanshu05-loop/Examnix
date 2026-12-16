import type { VercelRequest, VercelResponse } from "@vercel/node"
import { dispatchPlatformRequest } from "../server/platform.js"
import { MAX_STUDY_MATERIAL_BYTES } from "../server/teacherMaterials.js"

export const config = {
  api: {
    bodyParser: false,
  },
}

export default async function teacherMaterialUpload(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only." })

  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += data.length
    if (size > MAX_STUDY_MATERIAL_BYTES) {
      return res.status(413).json({ error: "PDF files must be no larger than 4.5 MB." })
    }
    chunks.push(data)
  }

  const url = new URL(req.url || "/", "http://localhost")
  const instituteId = url.searchParams.get("instituteId") || ""
  const result = await dispatchPlatformRequest({
    method: req.method,
    url: `/api/platform/teacher/notes/upload-file?instituteId=${encodeURIComponent(instituteId)}`,
    headers: req.headers,
    body: {},
    rawBody: Buffer.concat(chunks),
  })
  for (const [name, value] of Object.entries(result.headers || {})) res.setHeader(name, value)
  return res.status(result.status).json(result.json)
}
