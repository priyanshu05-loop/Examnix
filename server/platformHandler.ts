import type { VercelRequest, VercelResponse } from "@vercel/node"
import { dispatchPlatformRequest } from "./platform.js"

export async function platformHandler(req: VercelRequest, res: VercelResponse) {
  const result = await dispatchPlatformRequest({
    method: req.method || "GET",
    url: req.url || "/",
    headers: req.headers,
    body: req.body,
  })
  for (const [name, value] of Object.entries(result.headers || {})) res.setHeader(name, value)
  if (result.body) return res.status(result.status).send(result.body)
  return res.status(result.status).json(result.json)
}
