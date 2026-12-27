// Vercel Serverless — thin wrapper over server/core.ts (shared with Vite dev shim)
export const maxDuration = 30
import type { VercelRequest, VercelResponse } from "@vercel/node"
import { handleChat } from "../../server/core.js"
import { refuseTool } from "../../server/toolAccess.js"

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" })
  const refused = await refuseTool(req.headers, "ai")
  if (refused) return res.status(refused.status).json(refused.json)
  const out = await handleChat({ ...(req.body || {}), authHeader: (req.headers.authorization as string) || "" })
  return res.status(out.status).json(out.json)
}
