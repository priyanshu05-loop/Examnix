import { MembershipRole } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { currentStudent, requireMembership, requireUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"
import { dayString, indiaToday, isManager, parseDay } from "./attendance.js"
import { countDevices, familyKeys, sendPush, staffKey } from "./push.js"

type JsonRecord = Record<string, unknown>
type ClassRef = { standard: string; batch: string | null }
export type NoticeTarget = { audience: string; standard: string | null; batch: string | null; expiresOn: string | null }
export type NoticeViewer =
  | { kind: "manager" }
  | { kind: "viewer" }
  | { kind: "teacher"; classes: ClassRef[] }
  | { kind: "student"; standard: string; batch: string | null }

const AUDIENCES = ["ALL", "TEACHERS", "STUDENTS"]

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown, status = 200): PlatformResponse {
  return { status, headers: { "Cache-Control": "no-store" }, json }
}

function text(value: unknown, label: string, max: number, required = true): string {
  const result = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : ""
  if (required && !result) fail(400, `${label} is required.`)
  if (result.length > max) fail(400, `${label} must be at most ${max} characters.`)
  return result
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase()

/** Who sees a notice. Owners and admins see all of them, including expired ones. */
export function noticeVisible(notice: NoticeTarget, viewer: NoticeViewer, today: string): boolean {
  if (viewer.kind === "manager") return true
  if (notice.expiresOn && notice.expiresOn < today) return false
  if (viewer.kind === "viewer") return notice.audience === "ALL" && !notice.standard
  if (viewer.kind === "teacher") {
    if (notice.audience === "STUDENTS") return false
    return !notice.standard || viewer.classes.some((item) =>
      same(item.standard, notice.standard) && (!notice.batch || !item.batch || same(item.batch, notice.batch)))
  }
  if (notice.audience === "TEACHERS") return false
  return !notice.standard || (same(viewer.standard, notice.standard) && (!notice.batch || same(viewer.batch, notice.batch)))
}

async function listNotices(instituteId: string, viewer: NoticeViewer) {
  const today = indiaToday()
  const rows = await prisma.notice.findMany({ where: { instituteId }, orderBy: { createdAt: "desc" }, take: 300 })
  return rows
    .map(({ instituteId: _instituteId, createdByUserId: _createdByUserId, ...row }) => ({ ...row, expiresOn: row.expiresOn ? dayString(row.expiresOn) : null }))
    .filter((notice) => noticeVisible(notice, viewer, today))
    .map((notice) => ({ ...notice, expired: Boolean(notice.expiresOn && notice.expiresOn < today) }))
    .sort((a, b) => Number(b.pinned && !b.expired) - Number(a.pinned && !a.expired))
    .slice(0, 100)
}

/** Everyone who should get this notice on their phone. Owners and admins get the ones for everyone and for teachers. */
async function noticeOwners(instituteId: string, notice: NoticeTarget): Promise<{ teachers: string[]; others: string[] }> {
  const today = indiaToday()
  const [members, assignments, students] = await Promise.all([
    notice.audience === "STUDENTS" ? [] : prisma.membership.findMany({ where: { instituteId, status: "ACTIVE" }, select: { userId: true, role: true } }),
    notice.audience === "STUDENTS" ? [] : prisma.teacherAssignment.findMany({ where: { instituteId }, select: { userId: true, standard: true, batch: true } }),
    notice.audience === "TEACHERS" ? [] : prisma.studentProfile.findMany({ where: { instituteId, isActive: true }, select: { id: true, standard: true, batch: true } }),
  ])
  const staff = members.filter(({ userId, role }) => noticeVisible(notice, isManager(role) ? { kind: "manager" }
    : role === MembershipRole.VIEWER ? { kind: "viewer" }
      : { kind: "teacher", classes: assignments.filter((item) => item.userId === userId) }, today))
  const isTeacher = (member: { role: MembershipRole }) => member.role === MembershipRole.CONDUCTOR
  return {
    teachers: staff.filter(isTeacher).map((member) => staffKey(member.userId)),
    others: [...staff.filter((member) => !isTeacher(member)).map((member) => staffKey(member.userId)), ...familyKeys(students.filter((student) => noticeVisible(notice, { kind: "student", standard: student.standard, batch: student.batch }, today)))],
  }
}

async function pushNotice(instituteId: string, instituteName: string, noticeId: string, data: ReturnType<typeof noticeData>): Promise<number> {
  const target = { ...data, expiresOn: data.expiresOn ? dayString(data.expiresOn) : null }
  if (target.expiresOn && target.expiresOn < indiaToday()) return 0
  try {
    const { teachers, others } = await noticeOwners(instituteId, target)
    const message = { instituteId, title: `${instituteName}: ${data.title}`, body: data.body, tag: `notice-${noticeId}` }
    const { devices } = await sendPush([{ ...message, to: others, url: "?tab=notices" }, { ...message, to: teachers, url: "/teacher?tab=notices" }])
    await prisma.notice.updateMany({ where: { id: noticeId, instituteId }, data: { pushedAt: new Date(), pushedCount: devices } })
    return devices
  } catch (error) {
    // The notice itself is saved; only the phone notification failed.
    console.error("Could not send the notice to phones.", error)
    return 0
  }
}

/** The newest notices a student (or their parent) may see. */
export async function studentNotices(student: { instituteId: string; standard: string; batch: string | null }, max: number) {
  const notices = await listNotices(student.instituteId, { kind: "student", standard: student.standard, batch: student.batch })
  return notices.slice(0, max).map(({ id, title, body, createdAt }) => ({ id, title, body, createdAt }))
}

function noticeData(body: JsonRecord) {
  const audience = text(body.audience, "Audience", 10).toUpperCase()
  if (!AUDIENCES.includes(audience)) fail(400, "Choose who should see this notice.")
  const standard = text(body.standard, "Class", 80, false) || null
  return {
    title: text(body.title, "Title", 120),
    body: text(body.body, "Message", 3000),
    audience,
    standard,
    batch: standard ? text(body.batch, "Batch", 100, false) || null : null,
    pinned: body.pinned === true,
    expiresOn: body.expiresOn ? parseDay(body.expiresOn, "Last day") : null,
  }
}

export async function dispatchNoticesRequest(request: PlatformRequest, path: string, body: JsonRecord): Promise<PlatformResponse | null> {
  const method = request.method.toUpperCase()
  if (path === "/student/notices") {
    if (method !== "GET") fail(405, "Method not allowed.")
    const student = await currentStudent(request.headers)
    if (!student) fail(401, "Enter your student access code to continue.")
    return ok({ notices: await listNotices(student.instituteId, { kind: "student", standard: student.standard, batch: student.batch }) })
  }

  const route = /^\/institutes\/([a-f\d]{24})\/notices(?:\/([a-f\d]{24}|reach))?$/.exec(path)
  if (!route) return null
  const [, instituteId, noticeId] = route
  const user = await requireUser(request.headers)
  const { role, institute } = await requireMembership(user.id, instituteId, [
    MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
  ])
  const canManage = isManager(role)

  if (method === "GET" && !noticeId) {
    const viewer: NoticeViewer = canManage ? { kind: "manager" }
      : role === MembershipRole.VIEWER ? { kind: "viewer" }
        : { kind: "teacher", classes: await prisma.teacherAssignment.findMany({ where: { instituteId, userId: user.id }, select: { standard: true, batch: true } }) }
    return ok({ canManage, notices: await listNotices(instituteId, viewer) })
  }
  if (!canManage) fail(403, "Only the owner or an admin can post notices.")
  if (noticeId === "reach") {
    if (method !== "GET") fail(405, "Method not allowed.")
    const params = new URL(request.url, "http://localhost").searchParams
    const standard = params.get("standard") || null
    const { teachers, others } = await noticeOwners(instituteId, { audience: params.get("audience") || "ALL", standard, batch: standard ? params.get("batch") || null : null, expiresOn: null })
    return ok({ devices: await countDevices([...teachers, ...others]) })
  }
  if (method === "POST" && !noticeId) {
    const data = noticeData(body)
    const notice = await prisma.notice.create({ data: { instituteId, ...data, createdByUserId: user.id, createdByName: user.name } })
    return ok({ id: notice.id, devices: body.notify === true ? await pushNotice(instituteId, institute.name, notice.id, data) : null }, 201)
  }
  if (method === "PATCH" && noticeId) {
    const data = noticeData(body)
    const updated = await prisma.notice.updateMany({ where: { id: noticeId, instituteId }, data })
    if (!updated.count) fail(404, "Notice not found.")
    return ok({ ok: true, devices: body.notify === true ? await pushNotice(instituteId, institute.name, noticeId, data) : null })
  }
  if (method === "DELETE" && noticeId) {
    const deleted = await prisma.notice.deleteMany({ where: { id: noticeId, instituteId } })
    if (!deleted.count) fail(404, "Notice not found.")
    return ok({ ok: true })
  }
  fail(405, "Method not allowed.")
}
