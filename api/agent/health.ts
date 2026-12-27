// Vercel Serverless — real provider health (tiny ping)
export const maxDuration = 10
import type { VercelRequest, VercelResponse } from "@vercel/node"
import { handleHealth } from "../../server/core.js"
import { refuseTool } from "../../server/toolAccess.js"

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const refused = await refuseTool(req.headers, "review")
  if (refused) return res.status(refused.status).json(refused.json)
  const out = await handleHealth()
  return res.status(out.status).json(out.json)
}
