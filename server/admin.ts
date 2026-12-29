import { MembershipRole } from "../generated/prisma/index.js"
import { getEnv } from "./core.js"
import { prisma } from "./db.js"
import { appChanges } from "./instituteApp.js"
import { deleteInstitute } from "./instituteDelete.js"
import { BRAND_SELECT, logoChanges, profileChanges, publicBrand } from "./instituteProfile.js"
import { invitationOrigin, newOwnerInvitation } from "./invitations.js"
import { optionalEmail, optionalPhone } from "./people.js"
import { newInstituteTrialFields } from "./plans.js"
import { enforceRateLimit } from "./studentPortal.js"
import { currentUser, normalizeEmail, WITH_USER, type PlatformUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

/* Examnix's own page (/admin): add an institute that was sold, hand it to its owner, pause it, delete it.
   Shows counts only, never an institute's students, marks or fees. */

type JsonRecord = Record<string, unknown>

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown, status = 200): PlatformResponse {
  return { status, headers: { "Cache-Control": "no-store" }, json }
}

const adminEmails = () => getEnv("EXAMNIX_ADMIN_EMAILS").split(",").map(normalizeEmail).filter(Boolean)
export const isAdminEmail = (email: string) => adminEmails().includes(normalizeEmail(email))
/** Once Examnix has an admin, only the admin adds institutes. */
export const signupOpen = () => adminEmails().length === 0

const SELECT = { ...BRAND_SELECT, createdAt: true, ownerName: true, ownerPhone: true } as const

async function listInstitutes() {
  const [rows, owners, invitations, students, teachers] = await Promise.all([
    prisma.institute.findMany({ select: SELECT, orderBy: { createdAt: "desc" } }),
    prisma.membership.findMany({ where: { role: MembershipRole.OWNER, status: "ACTIVE", ...WITH_USER }, select: { instituteId: true, user: { select: { name: true, email: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.invitation.findMany({ where: { role: MembershipRole.OWNER }, select: { instituteId: true, email: true, expiresAt: true }, orderBy: { createdAt: "desc" } }),
    prisma.studentProfile.groupBy({ by: ["instituteId"], where: { isActive: true }, _count: { _all: true } }),
    prisma.membership.groupBy({ by: ["instituteId"], where: { role: MembershipRole.CONDUCTOR, status: "ACTIVE" }, _count: { _all: true } }),
  ])
  const count = (list: { instituteId: string; _count: { _all: number } }[], id: string) => list.find((item) => item.instituteId === id)?._count._all ?? 0
  return rows.map((row) => {
    const joined = owners.find((item) => item.instituteId === row.id)
    const waiting = invitations.find((item) => item.instituteId === row.id)
    return {
      brand: publicBrand(row),
      createdAt: row.createdAt,
      students: count(students, row.id),
      teachers: count(teachers, row.id),
      owner: {
        name: joined?.user.name ?? row.ownerName ?? "",
        email: joined?.user.email ?? waiting?.email ?? "",
        phone: row.ownerPhone ?? "",
        status: joined ? "JOINED" : waiting && waiting.expiresAt > new Date() ? "WAITING" : "EXPIRED",
      },
    }
  })
}

function ownerFields(body: JsonRecord) {
  const name = typeof body.ownerName === "string" ? body.ownerName.trim() : ""
  if (name.length < 2 || name.length > 100) fail(400, "Enter the owner's name.")
  const email = optionalEmail(body.ownerEmail, "Owner email") ?? fail(400, "Enter the owner's email.")
  const phone = optionalPhone(body.ownerPhone, "Owner phone") ?? fail(400, "Enter the owner's WhatsApp number.")
  return { name, email, phone }
}

type Institute = Parameters<typeof publicBrand>[0]
function ownerMessage(request: PlatformRequest, institute: Institute, owner: { name: string; email: string; phone: string }, code: string | null) {
  const { path, name } = publicBrand(institute)
  const app = `${invitationOrigin(request.headers).origin}${path ?? ""}`
  const signIn = `${app}/platform/sign-in`
  const access = code
    ? `1. Open ${signIn}\n2. Sign in with ${owner.email} and the code we email you\n3. Enter your access code: ${code}\n\nThe access code works for 7 days, only with this email. You need it only once.`
    : `Sign in as the owner with ${owner.email}:\n${signIn}`
  return {
    phone: owner.phone,
    code,
    message: `Hello ${owner.name}! Your ${name} app is ready.\n\n${access}${code ? `\n\nApp link for your students, parents and teachers:\n${app}` : ""}\n\nAfter signing in, open Settings > Our app to send the app to everyone.`,
  }
}

async function addInstitute(request: PlatformRequest, admin: PlatformUser, body: JsonRecord, uniqueSlug: (name: string) => Promise<string>) {
  // Everything is checked before anything is saved.
  const { name } = profileChanges({ name: body.name })
  const owner = ownerFields(body)
  const data = {
    name: name!, ownerName: owner.name, ownerPhone: owner.phone,
    ...appChanges({ appName: body.appName, color: body.color }),
    ...logoChanges({ dataUrl: body.dataUrl, iconDataUrl: body.iconDataUrl ?? null }),
    slug: await uniqueSlug(name!), ...newInstituteTrialFields(),
  }
  const { institute, code } = await prisma.$transaction(async (tx) => {
    const institute = await tx.institute.create({ data, select: SELECT })
    const invitation = newOwnerInvitation({ instituteId: institute.id, email: owner.email, createdById: admin.id })
    await tx.invitation.create({ data: invitation.data })
    return { institute, code: invitation.code }
  })
  return { id: institute.id, send: ownerMessage(request, institute, owner, code) }
}

/** The message for the owner. Before they join it holds a fresh access code, and older codes and links stop working. */
async function ownerLink(request: PlatformRequest, admin: PlatformUser, institute: Institute, body: JsonRecord) {
  const owner = ownerFields(body)
  const joined = await prisma.membership.findFirst({ where: { instituteId: institute.id, role: MembershipRole.OWNER, status: "ACTIVE", ...WITH_USER }, select: { user: { select: { email: true } } }, orderBy: { createdAt: "asc" } })
  await prisma.institute.update({ where: { id: institute.id }, data: { ownerName: owner.name, ownerPhone: owner.phone } })
  if (joined) return { send: ownerMessage(request, institute, { ...owner, email: joined.user.email }, null) }
  await prisma.invitation.updateMany({ where: { instituteId: institute.id, role: MembershipRole.OWNER, expiresAt: { gt: new Date() } }, data: { expiresAt: new Date() } })
  const { code, data } = newOwnerInvitation({ instituteId: institute.id, email: owner.email, createdById: admin.id })
  await prisma.invitation.create({ data })
  return { send: ownerMessage(request, institute, owner, code) }
}

/** "Free demo" on the home page. Anyone can send it, so it is limited and stores only what the form asks. */
async function askForDemo(request: PlatformRequest, body: JsonRecord) {
  const field = (key: string, label: string) => {
    const value = typeof body[key] === "string" ? (body[key] as string).trim().replace(/\s+/g, " ") : ""
    if (value.length < 2 || value.length > 100) fail(400, `Enter ${label}.`)
    return value
  }
  const data = { name: field("name", "your name"), institute: field("institute", "your institute's name"), city: field("city", "your city") }
  const phone = (optionalPhone(body.phone, "Phone number") ?? "").replace(/^(\+91|91|0)(?=\d{10}$)/, "")
  if (!/^[6-9]\d{9}$/.test(phone)) fail(400, "Enter a 10-digit mobile number.")
  await enforceRateLimit(request.headers, "demo", 5, "You have sent this a few times already. We will call you soon.")
  // The same person asking again updates the waiting request.
  const waiting = await prisma.demoRequest.updateMany({ where: { phone, doneAt: null }, data })
  // doneAt is written as null (not left out) so the filter above matches it in MongoDB.
  if (!waiting.count) await prisma.demoRequest.create({ data: { ...data, phone, doneAt: null } })
  return { ok: true }
}

const listDemos = async () => ({
  demos: await prisma.demoRequest.findMany({ orderBy: { createdAt: "desc" }, take: 200, select: { id: true, name: true, institute: true, phone: true, city: true, doneAt: true, createdAt: true } }),
})

export async function dispatchAdminRequest(request: PlatformRequest, path: string, body: JsonRecord, uniqueSlug: (name: string) => Promise<string>): Promise<PlatformResponse | null> {
  if (path === "/public/signup" && request.method.toUpperCase() === "GET") return ok({ open: signupOpen() })
  const method = request.method.toUpperCase()
  if (path === "/public/demo") {
    if (method !== "POST") fail(405, "Method not allowed.")
    return ok(await askForDemo(request, body), 201)
  }
  if (!path.startsWith("/admin/")) return null
  const admin = await currentUser(request.headers)
  if (!admin) fail(401, "Sign in is required.")
  if (!isAdminEmail(admin.email)) fail(404, "Page not found.")

  if (path === "/admin/institutes" && method === "GET") return ok({ institutes: await listInstitutes() })
  if (path === "/admin/institutes" && method === "POST") {
    const added = await addInstitute(request, admin, body, uniqueSlug)
    return ok({ ...added, institutes: await listInstitutes() }, 201)
  }
  if (path === "/admin/demos" && method === "GET") return ok(await listDemos())
  const demo = /^\/admin\/demos\/([a-f\d]{24})$/.exec(path)
  if (demo && method === "PATCH") {
    const updated = await prisma.demoRequest.updateMany({ where: { id: demo[1] }, data: { doneAt: body.done === false ? null : new Date() } })
    if (!updated.count) fail(404, "This request was not found.")
    return ok(await listDemos())
  }
  const route = /^\/admin\/institutes\/([a-f\d]{24})(\/owner-link|\/delete)?$/.exec(path)
  if (!route) fail(404, "Page not found.")
  const institute = await prisma.institute.findUnique({ where: { id: route[1] }, select: SELECT })
  if (!institute) fail(404, "Institute not found.")
  if (route[2] === "/delete" && method === "POST") {
    // Stopped first, so nobody is adding data while it is being removed.
    const target = await prisma.institute.findUnique({ where: { id: institute.id }, select: { id: true, name: true, stoppedAt: true, razorpaySubscriptionId: true } })
    if (!target) fail(404, "Institute not found.")
    if (!target.stoppedAt) fail(409, "Stop this institute first, then delete it.")
    if (typeof body.confirmName !== "string" || body.confirmName.trim() !== target.name.trim()) fail(400, "The name does not match. Type the institute's full name.")
    await deleteInstitute(target)
    return ok({ institutes: await listInstitutes() })
  }
  if (route[2] === "/owner-link" && method === "POST") {
    const result = await ownerLink(request, admin, institute, body)
    return ok({ ...result, institutes: await listInstitutes() })
  }
  if (!route[2] && method === "PATCH") {
    const data = {
      ...("name" in body ? profileChanges({ name: body.name }) : {}),
      ...("appName" in body || "color" in body ? appChanges({ ...("appName" in body ? { appName: body.appName } : {}), ...("color" in body ? { color: body.color } : {}) }) : {}),
      ...("dataUrl" in body ? logoChanges({ dataUrl: body.dataUrl, iconDataUrl: body.iconDataUrl ?? null }) : {}),
      ...(typeof body.stopped === "boolean" ? { stoppedAt: body.stopped ? new Date() : null } : {}),
    }
    if (!Object.keys(data).length) fail(400, "Nothing to update.")
    await prisma.institute.update({ where: { id: institute.id }, data })
    return ok({ institutes: await listInstitutes() })
  }
  fail(405, "Method not allowed.")
}
