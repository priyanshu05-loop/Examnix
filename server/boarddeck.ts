import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { IncomingHttpHeaders } from "node:http"
import { MembershipRole, type Prisma } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { currentStudent, currentUser } from "./platformAuth.js"
import { teacherPermissions } from "./teacherPermissions.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

/* Examnix-Boarddeck (served at /boarddeck/) signs in with Examnix only:
 * institute staff and teachers through the examnix_session cookie, students through the
 * examnix_student access-code cookie. Only owners, admins and teachers (CONDUCTOR) may use
 * the Paper / DPP generator, whose script is served from here and never from the public site. */

const GENERATOR_ROLES: MembershipRole[] = [MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR]
const MAX_PROGRESS_BYTES = 2 * 1024 * 1024

export type BoardDeckAccess = {
  kind: "staff" | "viewer" | "student"
  ownerKey: string
  name: string
  role: MembershipRole | "STUDENT"
  institute: { id: string; name: string }
  canGenerate: boolean
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

export async function boardDeckAccess(headers: IncomingHttpHeaders): Promise<BoardDeckAccess | null> {
  const user = await currentUser(headers)
  if (user) {
    const memberships = await prisma.membership.findMany({
      where: { userId: user.id, status: "ACTIVE" },
      select: { role: true, institute: { select: { id: true, name: true } } },
      orderBy: { createdAt: "asc" },
    })
    if (memberships.length) {
      const generator = memberships.find((m) => GENERATOR_ROLES.includes(m.role))
      const primary = generator ?? memberships[0]
      // The owner/admin can switch the paper generator off for a teacher ("Question bank & paper maker").
      let canGenerate = memberships.some((m) => m.role === MembershipRole.OWNER || m.role === MembershipRole.ADMIN)
      for (const m of memberships) {
        if (canGenerate) break
        if (m.role === MembershipRole.CONDUCTOR) canGenerate = (await teacherPermissions(user, m.institute.id)).bank
      }
      return {
        kind: generator ? "staff" : "viewer",
        ownerKey: `user:${user.id}`,
        name: user.name,
        role: primary.role,
        institute: primary.institute,
        canGenerate,
      }
    }
  }
  const student = await currentStudent(headers)
  if (student) {
    return {
      kind: "student",
      ownerKey: `student:${student.id}`,
      name: student.name,
      role: "STUDENT",
      institute: student.institute,
      canGenerate: false,
    }
  }
  return null
}

async function requireAccess(headers: IncomingHttpHeaders): Promise<BoardDeckAccess> {
  const access = await boardDeckAccess(headers)
  if (!access) fail(401, "Sign in to Examnix as institute staff, a teacher, or with a student access code.")
  return access
}

let paperScript: Buffer | null = null
function readPaperScript(): Buffer {
  if (paperScript) return paperScript
  const candidates = [
    path.join(process.cwd(), "server/boarddeck/paper.js"),
    path.join(process.cwd(), "../server/boarddeck/paper.js"),
    path.join(process.cwd(), "../../server/boarddeck/paper.js"),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      paperScript = fs.readFileSync(candidate)
      return paperScript
    }
  }
  fail(500, "The paper generator is not available on this deployment.")
}

function progressTimestamp(data: unknown): number {
  if (!data || typeof data !== "object" || Array.isArray(data)) return 0
  const value = Number((data as Record<string, unknown>).updatedAt)
  return Number.isFinite(value) ? value : 0
}

export async function dispatchBoardDeckRequest(
  request: PlatformRequest,
  routePath: string,
  body: Record<string, unknown>,
): Promise<PlatformResponse | null> {
  if (!routePath.startsWith("/boarddeck/")) return null
  const method = request.method.toUpperCase()
  const noStore = { "Cache-Control": "private, no-store" }

  if (routePath === "/boarddeck/access" && method === "GET") {
    // Signed out is a normal answer here (the app shows its sign-in screen), so no 401 console noise.
    const access = await boardDeckAccess(request.headers)
    if (!access) return { status: 200, headers: noStore, json: { access: null } }
    const { ownerKey, ...publicAccess } = access
    // Opaque per-account id: the browser clears cached progress when a different account signs in.
    const accountId = createHash("sha256").update(`boarddeck:${ownerKey}`).digest("hex").slice(0, 24)
    return { status: 200, headers: noStore, json: { access: { ...publicAccess, accountId } } }
  }

  if (routePath === "/boarddeck/paper.js" && method === "GET") {
    const access = await requireAccess(request.headers)
    if (!access.canGenerate) fail(403, "Your account can't generate papers. Ask your institute owner or admin.")
    return {
      status: 200,
      headers: { ...noStore, "Content-Type": "application/javascript; charset=utf-8" },
      body: readPaperScript(),
    }
  }

  if (routePath === "/boarddeck/progress" && method === "GET") {
    const access = await requireAccess(request.headers)
    const stored = await prisma.boardDeckProgress.findUnique({ where: { ownerKey: access.ownerKey } })
    return { status: 200, headers: noStore, json: { data: stored?.data ?? null } }
  }

  if (routePath === "/boarddeck/progress" && method === "PUT") {
    const access = await requireAccess(request.headers)
    const data = body.data
    if (!data || typeof data !== "object" || Array.isArray(data)) fail(400, "Progress data must be a JSON object.")
    if (Buffer.byteLength(JSON.stringify(data), "utf8") > MAX_PROGRESS_BYTES) fail(413, "Progress data is too large.")
    const stored = await prisma.boardDeckProgress.findUnique({ where: { ownerKey: access.ownerKey } })
    // Another device saved newer progress: hand it back so the client merges and pushes again.
    if (stored && progressTimestamp(stored.data) > progressTimestamp(data)) {
      return { status: 200, headers: noStore, json: { stale: true, data: stored.data } }
    }
    await prisma.boardDeckProgress.upsert({
      where: { ownerKey: access.ownerKey },
      create: { ownerKey: access.ownerKey, data: data as Prisma.InputJsonObject },
      update: { data: data as Prisma.InputJsonObject },
    })
    return { status: 200, headers: noStore, json: { ok: true } }
  }

  fail(404, "Boarddeck route not found.")
}
