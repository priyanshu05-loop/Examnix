// Vercel Serverless — reports which provider env keys are configured (booleans only)
import type { VercelRequest, VercelResponse } from "@vercel/node"
import { handleStatus } from "../../server/core.js"
import { refuseTool } from "../../server/toolAccess.js"

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const refused = await refuseTool(req.headers, "ai")
  if (refused) return res.status(refused.status).json(refused.json)
  const out = await handleStatus()
  return res.status(out.status).json(out.json)
}
