import { MembershipRole } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

// Institute profile: logo, address and contact details. Examnix stays the main brand;
// these show small underneath it on receipts, pay slips, ID cards and parent reports.

type JsonRecord = Record<string, unknown>

export const MAX_LOGO_BYTES = 200 * 1024
const MANAGERS = [MembershipRole.OWNER, MembershipRole.ADMIN]
const MEMBERS = [...MANAGERS, MembershipRole.CONDUCTOR, MembershipRole.VIEWER]
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown): PlatformResponse {
  return { status: 200, headers: { "Cache-Control": "no-store" }, json }
}

export function logoUrl(instituteId: string, logoUpdatedAt: Date | null | undefined): string | null {
  return logoUpdatedAt ? `/api/platform/public/institute-logo/${instituteId}?v=${logoUpdatedAt.getTime()}` : null
}

export const PROFILE_SELECT = {
  id: true, name: true, address: true, contactPhone: true, contactEmail: true, gstin: true, logoUpdatedAt: true,
} as const

type ProfileRow = { id: string; name: string; address: string | null; contactPhone: string | null; contactEmail: string | null; gstin: string | null; logoUpdatedAt: Date | null }

export function publicProfile(row: ProfileRow) {
  return {
    name: row.name,
    address: row.address ?? null,
    phone: row.contactPhone ?? null,
    email: row.contactEmail ?? null,
    gstin: row.gstin ?? null,
    logoUrl: logoUrl(row.id, row.logoUpdatedAt),
  }
}

/** Validates a PATCH body; only the keys present are changed. Empty string clears a field. */
export function profileChanges(body: JsonRecord): Record<string, string | null> {
  const data: Record<string, string | null> = {}
  const str = (key: string) => (typeof body[key] === "string" ? (body[key] as string).trim() : body[key] == null ? "" : String(body[key]).trim())
  if ("name" in body) {
    const name = str("name")
    if (name.length < 2 || name.length > 120) fail(400, "Institute name must be 2 to 120 characters.")
    data.name = name
  }
  if ("address" in body) {
    const address = str("address").replace(/[\s,]*\n[\s,]*/g, ", ")
    if (address.length > 200) fail(400, "Address must be at most 200 characters.")
    data.address = address || null
  }
  if ("phone" in body) {
    const digits = str("phone").replace(/[\s-]/g, "").replace(/^(\+91|91)(?=\d{10}$)/, "")
    if (digits && !/^\d{10}$/.test(digits)) fail(400, "Enter a 10-digit phone number.")
    data.contactPhone = digits || null
  }
  if ("email" in body) {
    const email = str("email").toLowerCase()
    if (email && (email.length > 254 || !EMAIL.test(email))) fail(400, "Enter a valid email address.")
    data.contactEmail = email || null
  }
  if ("gstin" in body) {
    const gstin = str("gstin").toUpperCase()
    if (gstin && !GSTIN.test(gstin)) fail(400, "GSTIN should be 15 characters, like 27ABCDE1234F1Z5.")
    data.gstin = gstin || null
  }
  if (!Object.keys(data).length) fail(400, "Nothing to update.")
  return data
}

const PROFILE_ROUTE = /^\/institutes\/([a-f\d]{24})\/(profile|logo)$/
const PUBLIC_LOGO = /^\/public\/institute-logo\/([a-f\d]{24})$/

export async function dispatchInstituteProfileRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()

  const logo = PUBLIC_LOGO.exec(path)
  if (logo) {
    if (method !== "GET") fail(405, "Method not allowed.")
    const row = await prisma.institute.findUnique({ where: { id: logo[1] }, select: { logoData: true } })
    const match = row?.logoData ? /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(row.logoData) : null
    if (!match) fail(404, "No logo.")
    return {
      status: 200,
      headers: { "Content-Type": match[1], "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" },
      body: Buffer.from(match[2], "base64"),
    }
  }

  const route = PROFILE_ROUTE.exec(path)
  if (!route) return null
  const [, instituteId, kind] = route
  const user = await requireUser(request.headers)

  if (kind === "profile" && method === "GET") {
    await requireMembership(user.id, instituteId, MEMBERS)
  } else {
    await requireMembership(user.id, instituteId, MANAGERS)
    if (kind === "profile" && method === "PATCH") {
      await prisma.institute.update({ where: { id: instituteId }, data: profileChanges(body) })
    } else if (kind === "logo" && method === "PUT") {
      const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl : ""
      const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
      if (!match) fail(400, "Upload a JPG, PNG or WebP logo.")
      if (Buffer.byteLength(match[1], "base64") > MAX_LOGO_BYTES) fail(413, "The logo is too large. Please choose a smaller image.")
      await prisma.institute.update({ where: { id: instituteId }, data: { logoData: dataUrl, logoUpdatedAt: new Date() } })
    } else if (kind === "logo" && method === "DELETE") {
      await prisma.institute.update({ where: { id: instituteId }, data: { logoData: null, logoUpdatedAt: null } })
    } else {
      fail(405, "Method not allowed.")
    }
  }
  const row = await prisma.institute.findUnique({ where: { id: instituteId }, select: PROFILE_SELECT })
  if (!row) fail(404, "Institute not found.")
  return ok({ profile: publicProfile(row) })
}
