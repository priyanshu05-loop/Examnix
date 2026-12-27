import type { IncomingHttpHeaders } from "node:http"
import { AttemptStatus, MembershipRole } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { randomToken, requireMembership, requireRunning, requireUser, type PlatformUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"
import { studentAttendanceSummary } from "./attendance.js"
import { claimPayment, studentClaims, studentFeeSummary } from "./fees.js"
import { studentClassRank } from "./centralExams.js"
import { studentNotices } from "./notices.js"
import { forgetPushOwners, parentKey } from "./push.js"
import { appManifest } from "./instituteApp.js"
import { BRAND_SELECT, PROFILE_SELECT, publicBrand, publicProfile } from "./instituteProfile.js"

type JsonRecord = Record<string, unknown>
export type Context = { user: PlatformUser; instituteId: string; instituteName: string; appPath: string | null }
export type AppOrigin = (headers: IncomingHttpHeaders) => URL

/** A parent's link keeps working for a year, or until the institute makes a new one. */
export const LINK_DAYS = 365
const MAX_REMARK = 300
const INVALID_LINK = "This report link isn't valid any more. Please ask the institute for a new one."

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown): PlatformResponse {
  return { status: 200, headers: { "Cache-Control": "no-store" }, json }
}

export function idList(value: unknown, max = 1000): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((id): id is string => typeof id === "string" && /^[a-f\d]{24}$/i.test(id)))].slice(0, max)
}

function text(value: unknown, max: number): string {
  const result = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : ""
  if (result.length > max) fail(400, `Must be at most ${max} characters.`)
  return result
}

/** `appPath` is the institute's own app (/app/<slug>), when it has one. */
export function reportUrl(origin: URL, token: string, appPath: string | null): string {
  return new URL(`${appPath ?? ""}/parent/report/${token}`, origin).toString()
}

export function reportMessage(input: { parentName: string | null; studentName: string; instituteName: string; url: string }): string {
  return `Dear ${input.parentName || "Parent"}, here is ${input.studentName}'s progress report from ${input.instituteName}: ${input.url} It shows tests, attendance and fees, always up to date.`
}

function newToken(): string {
  // 24 random bytes → 32 URL-safe characters.
  return randomToken(24)
}

export async function managerContext(request: PlatformRequest, instituteId: string): Promise<Context> {
  const user = await requireUser(request.headers)
  const membership = await requireMembership(user.id, instituteId, [MembershipRole.OWNER, MembershipRole.ADMIN])
  const institute = await prisma.institute.findUnique({ where: { id: instituteId }, select: BRAND_SELECT })
  return { user, instituteId, instituteName: membership.institute.name, appPath: institute ? publicBrand(institute).path : null }
}

const STUDENT_SELECT = {
  id: true, name: true, rollNumber: true, standard: true, batch: true, parentName: true, parentPhone: true,
  reportRemark: true, reportRemarkAt: true, reportRemarkBy: true,
} as const

// ── Owner / admin ────────────────────────────────────────────────────────────

async function listStudents(context: Context, params: URLSearchParams, origin: URL) {
  const standard = params.get("standard") || ""
  const batch = params.get("batch") || ""
  const students = await prisma.studentProfile.findMany({
    where: { instituteId: context.instituteId, isActive: true, ...(standard ? { standard } : {}), ...(batch ? { batch } : {}) },
    select: STUDENT_SELECT,
  })
  const links = students.length
    ? await prisma.parentReportLink.findMany({ where: { instituteId: context.instituteId, studentProfileId: { in: students.map((student) => student.id) } } })
    : []
  const linkBy = new Map(links.map((link) => [link.studentProfileId, link]))
  const now = new Date()
  return {
    students: students
      .map((student) => {
        const link = linkBy.get(student.id)
        const live = link && link.expiresAt > now ? link : null
        return {
          ...student,
          link: live
            ? { url: reportUrl(origin, live.token, context.appPath), lastViewedAt: live.lastViewedAt, viewCount: live.viewCount, lastSentAt: live.lastSentAt, expiresAt: live.expiresAt }
            : null,
        }
      })
      .sort((a, b) => a.standard.localeCompare(b.standard, undefined, { numeric: true }) ||
        (a.batch || "").localeCompare(b.batch || "") ||
        (a.rollNumber || "").localeCompare(b.rollNumber || "", undefined, { numeric: true }) ||
        a.name.localeCompare(b.name)),
  }
}

/** Makes sure each chosen student has a live link (or a fresh one when rotate=true) and returns the WhatsApp texts. */
export async function ensureLinks(context: Context, body: JsonRecord, origin: URL) {
  const ids = idList(body.studentIds)
  const standard = text(body.standard, 20)
  if (!ids.length && !standard) fail(400, "Choose the students or a class.")
  const batch = text(body.batch, 40)
  const students = await prisma.studentProfile.findMany({
    where: ids.length
      ? { instituteId: context.instituteId, isActive: true, id: { in: ids } }
      : { instituteId: context.instituteId, isActive: true, standard, ...(batch ? { batch } : {}) },
    select: STUDENT_SELECT,
  })
  if (!students.length) fail(400, "No active students found.")
  const rotate = body.rotate === true
  const existing = await prisma.parentReportLink.findMany({ where: { studentProfileId: { in: students.map((student) => student.id) } } })
  const linkBy = new Map(existing.map((link) => [link.studentProfileId, link]))
  const now = new Date()
  const expiresAt = new Date(now.getTime() + LINK_DAYS * 24 * 60 * 60 * 1000)
  const result = []
  for (const student of students) {
    const current = linkBy.get(student.id)
    let token = current?.token
    if (!current || rotate || current.expiresAt <= now) {
      token = newToken()
      const data = { token, createdByName: context.user.name, expiresAt, lastViewedAt: null, viewCount: 0, lastSentAt: null }
      if (current) {
        await prisma.parentReportLink.update({ where: { id: current.id }, data })
        await forgetPushOwners([parentKey(student.id)])
      }
      else await prisma.parentReportLink.create({ data: { instituteId: context.instituteId, studentProfileId: student.id, ...data } })
    }
    const url = reportUrl(origin, token!, context.appPath)
    result.push({
      studentId: student.id, name: student.name, rollNumber: student.rollNumber, standard: student.standard, batch: student.batch,
      parentName: student.parentName, parentPhone: student.parentPhone, url,
      message: reportMessage({ parentName: student.parentName, studentName: student.name, instituteName: context.instituteName, url }),
    })
  }
  return { links: result }
}

export async function markSent(context: Context, body: JsonRecord) {
  const ids = idList(body.studentIds)
  if (!ids.length) fail(400, "Choose at least one student.")
  const updated = await prisma.parentReportLink.updateMany({
    where: { instituteId: context.instituteId, studentProfileId: { in: ids } },
    data: { lastSentAt: new Date() },
  })
  return { ok: true, marked: updated.count }
}

async function saveRemark(context: Context, studentId: string, body: JsonRecord) {
  const remark = text(body.remark, MAX_REMARK)
  const updated = await prisma.studentProfile.updateMany({
    where: { id: studentId, instituteId: context.instituteId },
    data: remark
      ? { reportRemark: remark, reportRemarkAt: new Date(), reportRemarkBy: context.user.name }
      : { reportRemark: null, reportRemarkAt: null, reportRemarkBy: null },
  })
  if (!updated.count) fail(404, "Student not found.")
  return { ok: true, remark: remark || null }
}

// ── Public report (no login; the link is the key) ────────────────────────────

const round = (value: number) => Math.round(value * 10) / 10

async function linkedStudent(token: string) {
  if (!/^[\w-]{20,64}$/.test(token)) fail(404, INVALID_LINK)
  const link = await prisma.parentReportLink.findUnique({ where: { token } })
  if (!link || link.expiresAt <= new Date()) fail(404, INVALID_LINK)
  await requireRunning(link.instituteId)
  const student = await prisma.studentProfile.findFirst({
    where: { id: link.studentProfileId, instituteId: link.instituteId, isActive: true },
    select: { ...STUDENT_SELECT, instituteId: true },
  })
  if (!student) fail(404, INVALID_LINK)
  return { link, student }
}

export async function publicReport(token: string) {
  const { link, student } = await linkedStudent(token)
  const [institute, attempts, rank, attendance, fees, notices, claims] = await Promise.all([
    prisma.institute.findUnique({ where: { id: link.instituteId }, select: PROFILE_SELECT }),
    prisma.examAttempt.findMany({
      where: { studentProfileId: student.id, status: AttemptStatus.SUBMITTED, exam: { is: { instituteId: link.instituteId } } },
      orderBy: { submittedAt: "desc" },
      take: 50,
      select: { submittedAt: true, marksObtained: true, maximumMarks: true, percentage: true, exam: { select: { title: true, subject: true } } },
    }),
    studentClassRank(link.instituteId, student),
    studentAttendanceSummary(link.instituteId, student.id),
    studentFeeSummary(link.instituteId, student.id),
    studentNotices(student, 5),
    studentClaims(link.instituteId, student.id),
  ])
  await prisma.parentReportLink.update({ where: { id: link.id }, data: { lastViewedAt: new Date(), viewCount: { increment: 1 } } })

  const bySubject = new Map<string, number[]>()
  for (const attempt of attempts) bySubject.set(attempt.exam.subject, [...(bySubject.get(attempt.exam.subject) || []), attempt.percentage || 0])
  const average = attempts.length ? round(attempts.reduce((sum, attempt) => sum + (attempt.percentage || 0), 0) / attempts.length) : null

  return {
    instituteName: institute?.name || "",
    institute: institute ? { name: institute.name, logoUrl: publicProfile(institute).logoUrl, address: institute.address ?? null, phone: institute.contactPhone ?? null, app: publicBrand(institute) } : null,
    student: { name: student.name, standard: student.standard, batch: student.batch, rollNumber: student.rollNumber },
    tests: {
      count: attempts.length,
      averagePercent: average,
      // Only this student's own rank and the class size — never other students' names or marks.
      rank: rank.own ? { position: rank.own.rank, of: rank.cohort.length } : null,
      recent: attempts.slice(0, 20).map((attempt) => ({
        title: attempt.exam.title, subject: attempt.exam.subject,
        date: attempt.submittedAt ? attempt.submittedAt.toISOString().slice(0, 10) : null,
        marks: attempt.marksObtained, maxMarks: attempt.maximumMarks,
        percent: attempt.percentage === null ? null : round(attempt.percentage),
      })),
      subjects: [...bySubject.entries()]
        .map(([subject, values]) => ({ subject, tests: values.length, averagePercent: round(values.reduce((sum, value) => sum + value, 0) / values.length) }))
        .sort((a, b) => a.subject.localeCompare(b.subject)),
    },
    attendance: {
      overall: attendance.overall,
      bySubject: attendance.bySubject,
      recentAbsences: attendance.recentAbsences,
    },
    fees,
    // How to pay by UPI, and the payments this family has reported.
    upi: fees && institute?.upiId ? { id: institute.upiId, claims } : null,
    notices,
    remark: student.reportRemark ? { text: student.reportRemark, at: student.reportRemarkAt, by: student.reportRemarkBy } : null,
    generatedAt: new Date().toISOString(),
  }
}

// ── Router ───────────────────────────────────────────────────────────────────

const OWNER_ROUTE = /^\/institutes\/([a-f\d]{24})\/parent-reports(?:\/(links|sent)|\/([a-f\d]{24})\/remark)?$/
const PUBLIC_ROUTE = /^\/public\/parent-report\/([^/]+?)(\/manifest|\/claims)?$/

export async function dispatchParentReportRequest(
  request: PlatformRequest,
  path: string,
  body: JsonRecord,
  appOrigin: AppOrigin,
): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()
  const publicRoute = PUBLIC_ROUTE.exec(path)
  if (publicRoute?.[2] === "/claims") {
    if (method !== "POST") fail(405, "Method not allowed.")
    const { student } = await linkedStudent(decodeURIComponent(publicRoute[1]))
    return ok(await claimPayment(student.instituteId, student.id, body))
  }
  if (publicRoute) {
    if (method !== "GET") fail(405, "Method not allowed.")
    if (publicRoute[2]) {
      // iPhones allow notifications only from the Home Screen; this makes that icon open the same report.
      const token = publicRoute[1]
      if (!/^[\w-]{20,64}$/.test(token)) fail(404, INVALID_LINK)
      const link = await prisma.parentReportLink.findUnique({ where: { token }, select: { instituteId: true, expiresAt: true } })
      const row = link && link.expiresAt > new Date() ? await prisma.institute.findUnique({ where: { id: link.instituteId }, select: BRAND_SELECT }) : null
      if (!row) fail(404, INVALID_LINK)
      const brand = publicBrand(row)
      if (brand.path) return ok(appManifest(brand, `${brand.path}/parent/report/${token}`))
      return ok({
        id: `/parent/report/${token}`, start_url: `/parent/report/${token}`, scope: "/", display: "standalone",
        name: brand.appName, short_name: brand.appName, theme_color: brand.color, background_color: "#F7F8FC",
        icons: [{ src: "/images/Examnix-logo.png", sizes: "506x506", type: "image/png", purpose: "any" }],
      })
    }
    return {
      status: 200,
      headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" },
      json: await publicReport(decodeURIComponent(publicRoute[1])),
    }
  }
  const route = OWNER_ROUTE.exec(path)
  if (!route) return null
  const [, instituteId, action, studentId] = route
  const context = await managerContext(request, instituteId)
  const params = new URL(request.url, "http://localhost").searchParams
  if (!action && !studentId && method === "GET") return ok(await listStudents(context, params, appOrigin(request.headers)))
  if (action === "links" && method === "POST") return ok(await ensureLinks(context, body, appOrigin(request.headers)))
  if (action === "sent" && method === "POST") return ok(await markSent(context, body))
  if (studentId && method === "PATCH") return ok(await saveRemark(context, studentId, body))
  fail(405, "This parent report action is not supported.")
}
