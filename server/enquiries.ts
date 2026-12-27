import { MembershipRole } from "../generated/prisma/index.js"
import type { Enquiry } from "../generated/prisma/index.js"
import { ENQUIRY_SOURCES, ENQUIRY_STATUSES, isOpenEnquiry, type EnquirySource, type EnquiryStatus } from "../src/config/enquiries.js"
import { dayString, indiaToday, parseDay } from "./attendance.js"
import { prisma } from "./db.js"
import { optionalPhone } from "./people.js"
import { requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"

/* People who asked about admission: who to call today, and who joined. Owner and admins only. */

type JsonRecord = Record<string, unknown>
const LIST_MAX = 1000

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown, status = 200): PlatformResponse {
  return { status, headers: { "Cache-Control": "no-store" }, json }
}

function text(value: unknown, label: string, max: number, required = false): string | null {
  const result = typeof value === "string" ? value.trim() : ""
  if (required && !result) fail(400, `${label} is required.`)
  if (result.length > max) fail(400, `${label} must be at most ${max} characters.`)
  return result || null
}

function choice<T extends string>(value: unknown, list: readonly T[], label: string): T {
  if (!list.includes(value as T)) fail(400, `Choose a ${label}.`)
  return value as T
}

/** Indian numbers are kept as 10 digits, so the same person is found again however it was typed. */
function phoneNumber(value: unknown): string {
  const phone = optionalPhone(value, "Phone") ?? fail(400, "Phone is required.")
  return phone.replace(/^(\+91|91|0)(?=\d{10}$)/, "")
}

const indiaDay = (date: Date) => dayString(new Date(date.getTime() + 5.5 * 60 * 60 * 1000))

function enquiryOut({ instituteId: _instituteId, updatedAt: _updatedAt, ...enquiry }: Enquiry) {
  return { ...enquiry, nextFollowUp: enquiry.nextFollowUp ? dayString(enquiry.nextFollowUp) : null }
}

/** Only the keys that were sent are changed. */
function enquiryChanges(body: JsonRecord) {
  return {
    ...("name" in body ? { name: text(body.name, "Name", 100, true)! } : {}),
    ...("phone" in body ? { phone: phoneNumber(body.phone) } : {}),
    ...("parentName" in body ? { parentName: text(body.parentName, "Parent's name", 100) } : {}),
    ...("standard" in body ? { standard: text(body.standard, "Class", 80) } : {}),
    ...("subjects" in body ? { subjects: text(body.subjects, "Subjects", 200) } : {}),
    ...("notes" in body ? { notes: text(body.notes, "Notes", 1000) } : {}),
    ...("source" in body ? { source: choice<EnquirySource>(body.source, ENQUIRY_SOURCES, "source") } : {}),
    ...("nextFollowUp" in body ? { nextFollowUp: body.nextFollowUp ? parseDay(body.nextFollowUp, "Next call date") : null } : {}),
  }
}

/** Someone with this phone who is already here. Only a hint: brothers and sisters share a number. */
async function samePhone(instituteId: string, phone: string, exceptId: string): Promise<string | null> {
  const phones = [phone, `+91${phone}`, `91${phone}`]
  const [student, enquiry] = await Promise.all([
    prisma.studentProfile.findFirst({ where: { instituteId, OR: [{ phone: { in: phones } }, { parentPhone: { in: phones } }] }, select: { name: true, standard: true } }),
    prisma.enquiry.findFirst({ where: { instituteId, phone, id: { not: exceptId } }, select: { name: true }, orderBy: { createdAt: "desc" } }),
  ])
  if (student) return `This phone number is also with student ${student.name} (Class ${student.standard}).`
  return enquiry ? `This phone number is also in the enquiry of ${enquiry.name}.` : null
}

async function list(instituteId: string) {
  const rows = await prisma.enquiry.findMany({ where: { instituteId }, orderBy: { createdAt: "desc" }, take: LIST_MAX })
  const today = indiaToday()
  const month = today.slice(0, 7)
  return {
    today,
    enquiries: rows.map(enquiryOut),
    summary: {
      thisMonth: rows.filter((row) => indiaDay(row.createdAt).startsWith(month)).length,
      joined: rows.filter((row) => row.status === "JOINED" && row.joinedAt && indiaDay(row.joinedAt).startsWith(month)).length,
      open: rows.filter((row) => isOpenEnquiry(row.status)).length,
    },
  }
}

export async function dispatchEnquiriesRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const route = /^\/institutes\/([a-f\d]{24})\/enquiries(?:\/([a-f\d]{24}))?$/.exec(path)
  if (!route) return null
  const [, instituteId, enquiryId] = route
  const method = request.method.toUpperCase()
  const user = await requireUser(request.headers)
  await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])

  if (!enquiryId && method === "GET") return ok(await list(instituteId))
  if (!enquiryId && method === "POST") {
    const data = enquiryChanges({ ...body, name: body.name, phone: body.phone, source: body.source })
    const enquiry = await prisma.enquiry.create({
      data: { ...data, name: data.name!, phone: data.phone!, source: data.source!, status: "NEW", instituteId, recordedByName: user.name },
    })
    return ok({ enquiry: enquiryOut(enquiry), samePhone: await samePhone(instituteId, enquiry.phone, enquiry.id) }, 201)
  }
  if (!enquiryId) fail(405, "Method not allowed.")

  const current = await prisma.enquiry.findFirst({ where: { id: enquiryId, instituteId } })
  if (!current) fail(404, "Enquiry not found.")
  if (method === "GET") return ok({ enquiry: enquiryOut(current) })
  if (method === "PATCH") {
    let status = "status" in body ? choice<EnquiryStatus>(body.status, ENQUIRY_STATUSES, "status") : null
    let studentProfileId: string | undefined
    if (body.studentProfileId) {
      const id = String(body.studentProfileId)
      const student = /^[a-f\d]{24}$/i.test(id) ? await prisma.studentProfile.findFirst({ where: { id, instituteId }, select: { id: true } }) : null
      if (!student) fail(400, "Student not found.")
      studentProfileId = student.id
      status = "JOINED"
    }
    const enquiry = await prisma.enquiry.update({
      where: { id: current.id },
      data: {
        ...enquiryChanges(body),
        ...(studentProfileId ? { studentProfileId } : {}),
        ...(status ? { status, joinedAt: status === "JOINED" ? current.joinedAt ?? new Date() : null } : {}),
        // Nobody needs to be called once it is decided.
        ...(status && !isOpenEnquiry(status) ? { nextFollowUp: null } : {}),
      },
    })
    return ok({ enquiry: enquiryOut(enquiry), samePhone: "phone" in body && enquiry.phone !== current.phone ? await samePhone(instituteId, enquiry.phone, enquiry.id) : null })
  }
  fail(405, "Method not allowed.")
}
