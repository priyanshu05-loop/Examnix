import type { VercelRequest, VercelResponse } from "@vercel/node"
import { handleRazorpayWebhook } from "../server/billing.js"

// Razorpay signs the exact bytes it sends, so the body must not be parsed before the check.
export const config = {
  api: {
    bodyParser: false,
  },
}

const MAX_WEBHOOK_BYTES = 1024 * 1024

export default async function razorpayWebhook(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only." })
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += data.length
    if (size > MAX_WEBHOOK_BYTES) return res.status(413).json({ error: "Payload too large." })
    chunks.push(data)
  }
  const header = req.headers["x-razorpay-signature"]
  const signature = Array.isArray(header) ? header[0] : header || ""
  try {
    const result = await handleRazorpayWebhook(Buffer.concat(chunks), signature)
    return res.status(result.status).json(result.json)
  } catch (error) {
    console.error("Razorpay webhook failed.", error)
    // A 500 makes Razorpay retry later, which is what we want after a temporary database error.
    return res.status(500).json({ error: "Webhook could not be processed." })
  }
}
