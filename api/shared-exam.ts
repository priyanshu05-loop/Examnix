import type { VercelRequest, VercelResponse } from "@vercel/node"
import { createSharedExam, readSharedExam } from "../server/sharedExam.js"

export const config = { api: { bodyParser: { sizeLimit: "4mb" } } }
export const maxDuration = 10

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store")

  if (req.method === "GET") {
    const id = typeof req.query.id === "string" ? req.query.id : ""
    const out = await readSharedExam(id)
    return res.status(out.status).json(out.json)
  }

  if (req.method === "POST") {
    const out = await createSharedExam(req.body, (req.headers.authorization as string) || "")
    return res.status(out.status).json(out.json)
  }

  res.setHeader("Allow", "GET, POST")
  return res.status(405).json({ error: "GET or POST only" })
}
