import "server-only"
import { createHash } from "node:crypto"

/**
 * Lifetime access: anyone signed into Examnix (teacher / institute account or student portal)
 * gets unlimited Priza lessons, follow-ups and voice. Priza is served on the same domain at
 * /priza, so the browser already sends Examnix's session cookies here; we ask Examnix's own
 * API whether they are valid instead of touching its database.
 */

const COOKIES = ["examnix_session", "examnix_student"] as const
const TTL_MS = 5 * 60_000
const MAX_CACHE = 5000

export type Member = { kind: "user" | "student"; name: string | null }

const cache = new Map<string, { at: number; member: Member | null }>()

/**
 * Where Examnix's API lives. Never derived from request headers: a spoofed Host could point the
 * check at a server that always answers "signed in".
 */
function examnixOrigin() {
  const configured = process.env.EXAMNIX_ORIGIN?.replace(/\/$/, "")
  if (configured) return configured
  return process.env.NODE_ENV === "production" ? null : "http://localhost:5173"
}

function sessionCookies(req: Request): string | null {
  const all = req.headers.get("cookie")?.split(/;\s*/) ?? []
  const picked = all.filter((c) => COOKIES.some((name) => c.startsWith(`${name}=`) && c.length > name.length + 1))
  return picked.length ? picked.join("; ") : null
}

/** Examnix's answer, null when it says "not signed in", or "error" when it could not be asked. */
async function ask(origin: string, path: string, cookie: string): Promise<Record<string, unknown> | null | "error"> {
  try {
    const res = await fetch(`${origin}/api/platform${path}`, {
      headers: { cookie, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    })
    if (res.status === 401 || res.status === 403) return null
    if (!res.ok) return "error"
    return (await res.json().catch(() => ({}))) as Record<string, unknown>
  } catch (err) {
    console.error(`[examnix-auth] ${path} check failed`, err)
    return "error"
  }
}

const nameOf = (o: unknown): string | null => {
  const r = o as { name?: unknown; fullName?: unknown; email?: unknown } | null
  const v = r?.name ?? r?.fullName ?? null
  return typeof v === "string" && v.trim() ? v.trim() : null
}

/** The signed-in Examnix member behind this request, or null for anonymous visitors. */
export async function examnixMember(req: Request): Promise<Member | null> {
  const cookie = sessionCookies(req)
  if (!cookie) return null
  const origin = examnixOrigin()
  if (!origin) return null

  const key = createHash("sha256").update(cookie).digest("base64url")
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.member

  let member: Member | null = null
  let failed = false
  if (cookie.includes("examnix_session=")) {
    const me = await ask(origin, "/me", cookie)
    if (me === "error") failed = true
    else if (me?.user) member = { kind: "user", name: nameOf(me.user) }
  }
  if (!member && cookie.includes("examnix_student=")) {
    const me = await ask(origin, "/student/me", cookie)
    if (me === "error") failed = true
    else if (me?.student) member = { kind: "student", name: nameOf(me.student) }
  }

  // Don't remember a "no" caused by Examnix being briefly unreachable: ask again next time.
  if (!member && failed) return null
  if (cache.size >= MAX_CACHE) cache.clear()
  cache.set(key, { at: Date.now(), member })
  return member
}
