import type { VercelRequest, VercelResponse } from "@vercel/node"
import { dispatchPlatformRequest } from "./platform.js"

export async function platformHandler(req: VercelRequest, res: VercelResponse) {
  const url = new URL(req.url || "/", "http://localhost")
  // An institute's own app: vercel.json sends /app/<slug>/… here, and the address may still be the original one.
  const app = /^\/app\/([a-z0-9-]+)(?:\/|$)/.exec(url.pathname)
  const routePath = app ? `/public/app/${app[1]}/page` : url.searchParams.get("__platformPath")
  if (!routePath || !routePath.startsWith("/") || routePath.startsWith("//") ||
      routePath.includes("\\") || routePath.split("/").some((part) => part === "." || part === "..")) {
    return res.status(400).json({ error: "A valid platform API path is required." })
  }
  url.searchParams.delete("__platformPath")
  const dispatchUrl = new URL(routePath, "http://localhost")
  dispatchUrl.search = url.searchParams.toString()

  const result = await dispatchPlatformRequest({
    method: req.method || "GET",
    url: `/api/platform${dispatchUrl.pathname}${dispatchUrl.search}`,
    headers: req.headers,
    body: req.body,
  })
  for (const [name, value] of Object.entries(result.headers || {})) res.setHeader(name, value)
  if (result.body) return res.status(result.status).send(result.body)
  return res.status(result.status).json(result.json)
}
