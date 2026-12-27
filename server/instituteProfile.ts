import { MembershipRole } from "../generated/prisma/index.js"
import { APP_NAME_MAX, DEFAULT_COLOR } from "../src/config/brand.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

// Institute profile: logo, address and contact details, plus the brand of its own app (name, colour, icon).
// Portals, receipts, pay slips, ID cards and parent reports carry this brand.

type JsonRecord = Record<string, unknown>

export const MAX_LOGO_BYTES = 200 * 1024
const MANAGERS = [MembershipRole.OWNER, MembershipRole.ADMIN]
const MEMBERS = [...MANAGERS, MembershipRole.CONDUCTOR, MembershipRole.VIEWER]
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const UPI_ID = /^[a-z\d][a-z\d._-]{1,100}@[a-z][a-z\d]{1,60}$/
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

/** The form of an API address that works on its own (manifest, icons, notifications), not only through the pages' fetch helper. */
export function publicApiUrl(url: string): string {
  const [route, query] = url.slice("/api/platform".length).split("?")
  return `/api/platform?${query ? `${query}&` : ""}__platformPath=${encodeURIComponent(route)}`
}

export const BRAND_SELECT = {
  id: true, slug: true, name: true, appName: true, brandColor: true, logoUpdatedAt: true, appIconUpdatedAt: true, stoppedAt: true,
} as const

type BrandRow = { id: string; slug: string; name: string; appName: string | null; brandColor: string | null; logoUpdatedAt: Date | null; appIconUpdatedAt: Date | null; stoppedAt: Date | null }

/** What anyone may see of an institute. `path` is null until the owner has given the app a logo. */
export function publicBrand(row: BrandRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    appName: row.appName || row.name.slice(0, APP_NAME_MAX).trim(),
    color: row.brandColor || DEFAULT_COLOR,
    logoUrl: logoUrl(row.id, row.logoUpdatedAt),
    iconUrl: row.appIconUpdatedAt ? `/api/platform/public/app-icon/${row.id}?v=${row.appIconUpdatedAt.getTime()}` : null,
    stopped: Boolean(row.stoppedAt),
    path: row.appIconUpdatedAt ? `/app/${row.slug}` : null,
  }
}
export type PublicBrand = ReturnType<typeof publicBrand>

const MAX_ICON_BYTES = 1024 * 1024
/** Checks that this really is a 512 px square PNG, which phones need for an app icon. */
export function iconBytes(dataUrl: unknown): Buffer {
  const match = typeof dataUrl === "string" ? /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl) : null
  const bytes = match ? Buffer.from(match[1], "base64") : null
  if (!bytes || bytes.length < 33 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || bytes.readUInt32BE(16) !== 512 || bytes.readUInt32BE(20) !== 512) {
    fail(400, "The app icon could not be read. Upload the logo again.")
  }
  if (bytes.length > MAX_ICON_BYTES) fail(413, "The app icon is too large. Please choose a simpler image.")
  return bytes
}

export const PROFILE_SELECT = {
  ...BRAND_SELECT, address: true, contactPhone: true, contactEmail: true, gstin: true, upiId: true, showFeesToStudents: true,
} as const

type ProfileRow = BrandRow & { address: string | null; contactPhone: string | null; contactEmail: string | null; gstin: string | null; upiId: string | null; showFeesToStudents: boolean | null }

export function publicProfile(row: ProfileRow) {
  return {
    name: row.name,
    address: row.address ?? null,
    phone: row.contactPhone ?? null,
    email: row.contactEmail ?? null,
    gstin: row.gstin ?? null,
    upiId: row.upiId ?? null,
    showFeesToStudents: row.showFeesToStudents !== false,
    logoUrl: logoUrl(row.id, row.logoUpdatedAt),
    app: publicBrand(row),
  }
}

/** Validates a PATCH body; only the keys present are changed. Empty string clears a field. */
type ProfileChanges = { name?: string; address?: string | null; contactPhone?: string | null; contactEmail?: string | null; gstin?: string | null; upiId?: string | null; showFeesToStudents?: boolean }
export function profileChanges(body: JsonRecord): ProfileChanges {
  const data: ProfileChanges = {}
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
  if ("upiId" in body) {
    const upiId = str("upiId").replace(/\s/g, "").toLowerCase()
    if (upiId && !UPI_ID.test(upiId)) fail(400, "UPI ID should look like name@bank, for example 98xxxxxxxx@ybl.")
    data.upiId = upiId || null
  }
  if (typeof body.showFeesToStudents === "boolean") data.showFeesToStudents = body.showFeesToStudents
  if (!Object.keys(data).length) fail(400, "Nothing to update.")
  return data
}

/** The logo for pages and prints, and (when sent along) the app icon made from it. */
export function logoChanges(body: JsonRecord) {
  const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl : ""
  const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
  if (!match) fail(400, "Upload a JPG, PNG or WebP logo.")
  if (Buffer.byteLength(match[1], "base64") > MAX_LOGO_BYTES) fail(413, "The logo is too large. Please choose a smaller image.")
  const icon = body.iconDataUrl === undefined ? {} : { appIconData: (iconBytes(body.iconDataUrl), body.iconDataUrl as string), appIconUpdatedAt: new Date() }
  return { logoData: dataUrl, logoUpdatedAt: new Date(), ...icon }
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
    const { role } = await requireMembership(user.id, instituteId, MANAGERS)
    if (kind === "profile" && method === "PATCH") {
      const data = profileChanges(body)
      if (data.upiId !== undefined && role !== MembershipRole.OWNER) {
        // Fees are paid to this ID, so an admin may not redirect them.
        const current = await prisma.institute.findUnique({ where: { id: instituteId }, select: { upiId: true } })
        if ((current?.upiId ?? null) !== data.upiId) fail(403, "Only the institute owner can change the UPI ID.")
      }
      await prisma.institute.update({ where: { id: instituteId }, data })
    } else if (kind === "logo" && method === "PUT") {
      await prisma.institute.update({ where: { id: instituteId }, data: logoChanges(body) })
    } else if (kind === "logo" && method === "DELETE") {
      // The app icon stays, so apps already installed keep working.
      await prisma.institute.update({ where: { id: instituteId }, data: { logoData: null, logoUpdatedAt: null } })
    } else {
      fail(405, "Method not allowed.")
    }
  }
  const row = await prisma.institute.findUnique({ where: { id: instituteId }, select: PROFILE_SELECT })
  if (!row) fail(404, "Institute not found.")
  return ok({ profile: publicProfile(row) })
}
