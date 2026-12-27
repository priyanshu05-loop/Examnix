import { MembershipRole, type Prisma } from "../generated/prisma/index.js"
import { prisma } from "./db.js"
import { requireMembership, requireUser, type PlatformUser } from "./platformAuth.js"
import type { PlatformRequest, PlatformResponse } from "./platform.js"
import type { TeacherPermission } from "../src/config/teacherPermissions.js"
import { requireTeacherPermission } from "./teacherPermissions.js"
import { loadLectures } from "./timetable.js"
import { parentKey, sendPush, type PushJob } from "./push.js"

type JsonRecord = Record<string, unknown>
export type AttendanceStatus = "PRESENT" | "ABSENT" | "LATE" | "LEAVE"
type Assignment = { standard: string; subject: string; batch: string | null }
export type Context = { user: PlatformUser; role: MembershipRole; instituteId: string; instituteName: string; assignments: Assignment[] }

export const STATUSES: AttendanceStatus[] = ["PRESENT", "ABSENT", "LATE", "LEAVE"]
/** A sheet without a length counts as this long in teacher pay (fees.ts). */
const DEFAULT_MINUTES = 60
const DAY_MS = 24 * 60 * 60 * 1000
/** Teachers can take or correct a sheet until 48 h after the lecture day ends. Owners/admins always can. */
export const TEACHER_EDIT_WINDOW_MS = 48 * 60 * 60 * 1000
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function ok(json: unknown): PlatformResponse {
  return { status: 200, headers: { "Cache-Control": "no-store" }, json }
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase()

function text(value: unknown, label: string, max: number, required = true): string {
  const result = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : ""
  if (required && !result) fail(400, `${label} is required.`)
  if (result.length > max) fail(400, `${label} is too long.`)
  return result
}

/** Today's date in India as YYYY-MM-DD. */
export function indiaToday(now = Date.now()): string {
  return new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/** Parses YYYY-MM-DD to UTC midnight. */
export function parseDay(value: unknown, label = "Date"): Date {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) fail(400, `${label} must look like 2026-12-25.`)
  const date = new Date(`${raw}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) fail(400, `${label} is not a real date.`)
  return date
}

export function dayString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** True when a teacher may no longer change the sheet for this lecture day. */
export function teacherLocked(day: Date, now = Date.now()): boolean {
  // The lecture day ends at midnight India time; the window runs 48 h past that.
  const dayEndIndia = day.getTime() + DAY_MS - IST_OFFSET_MS
  return now > dayEndIndia + TEACHER_EDIT_WINDOW_MS
}

export function isManager(role: MembershipRole): boolean {
  return role === MembershipRole.OWNER || role === MembershipRole.ADMIN
}

/** May this person take attendance for this lecture? Teachers: only their assigned class/subject/batch. */
export function canTake(context: Pick<Context, "role" | "assignments">, standard: string, batch: string, subject: string): boolean {
  if (isManager(context.role)) return true
  if (context.role !== MembershipRole.CONDUCTOR) return false
  return context.assignments.some((assignment) =>
    same(assignment.standard, standard) && same(assignment.subject, subject) &&
    (assignment.batch === null || assignment.batch === "" || same(assignment.batch, batch)))
}

/** May this person see the register of this class (any subject)? */
function canViewClass(context: Context, standard: string, batch: string): boolean {
  if (context.role !== MembershipRole.CONDUCTOR) return true
  return context.assignments.some((assignment) =>
    same(assignment.standard, standard) && (assignment.batch === null || assignment.batch === "" || same(assignment.batch, batch)))
}

/** Present and late count as attended; leave is left out of the total; absent counts against. */
export function attendancePercent(counts: { present: number; late: number; absent: number }): number | null {
  const total = counts.present + counts.late + counts.absent
  return total ? Math.round(((counts.present + counts.late) / total) * 1000) / 10 : null
}

function prettyDay(day: Date): string {
  return day.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
}

/** WhatsApp text for a parent. Built on the server so a paid WhatsApp API can send the same words later. */
export function buildParentMessage(input: {
  status: AttendanceStatus
  studentName: string
  parentName: string | null
  subject: string
  day: Date
  instituteName: string
  today?: string
}): string {
  const label = prettyDay(input.day)
  const when = dayString(input.day) === (input.today ?? indiaToday()) ? `today (${label})` : `on ${label}`
  const what = input.status === "LATE" ? "came late" : input.status === "LEAVE" ? "was on leave" : "was absent"
  const ask = input.status === "ABSENT" ? " Please contact us if this is unexpected." : ""
  return `Dear ${input.parentName || "Parent"}, ${input.studentName} ${what} ${when} for the ${input.subject} lecture at ${input.instituteName}.${ask}`
}

const NOTIFY_STATUSES: AttendanceStatus[] = ["ABSENT", "LATE", "LEAVE"]

type NotifyStudent = { id: string; name: string; rollNumber: string | null; parentName: string | null; parentPhone: string | null }

function notifyEntries(
  context: Context,
  session: { subject: string; date: Date },
  records: { studentProfileId: string; status: string; parentNotifiedAt: Date | null }[],
  students: Map<string, NotifyStudent>,
) {
  return records
    .filter((record) => NOTIFY_STATUSES.includes(record.status as AttendanceStatus))
    .flatMap((record) => {
      const student = students.get(record.studentProfileId)
      if (!student) return []
      return [{
        studentId: student.id,
        name: student.name,
        rollNumber: student.rollNumber,
        status: record.status as AttendanceStatus,
        parentName: student.parentName,
        parentPhone: student.parentPhone,
        notifiedAt: record.parentNotifiedAt,
        message: buildParentMessage({
          status: record.status as AttendanceStatus,
          studentName: student.name,
          parentName: student.parentName,
          subject: session.subject,
          day: session.date,
          instituteName: context.instituteName,
        }),
      }]
    })
    .sort((a, b) => NOTIFY_STATUSES.indexOf(a.status) - NOTIFY_STATUSES.indexOf(b.status) || compareRoll(a, b))
}

async function sessionForNotify(context: Context, sessionId: string) {
  const session = await prisma.attendanceSession.findFirst({
    where: { id: sessionId, instituteId: context.instituteId },
    include: { records: { select: { studentProfileId: true, status: true, parentNotifiedAt: true } } },
  })
  if (!session) fail(404, "Attendance sheet not found.")
  if (!canTake(context, session.standard, session.batch, session.subject)) {
    fail(403, "You can only message parents for your own classes.")
  }
  return session
}

async function notifyList(context: Context, sessionId: string) {
  const session = await sessionForNotify(context, sessionId)
  const ids = session.records.filter((record) => NOTIFY_STATUSES.includes(record.status as AttendanceStatus)).map((record) => record.studentProfileId)
  const students = await prisma.studentProfile.findMany({
    where: { instituteId: context.instituteId, id: { in: ids } },
    select: { id: true, name: true, rollNumber: true, parentName: true, parentPhone: true },
  })
  return {
    session: sessionSummary(session),
    notify: notifyEntries(context, session, session.records, new Map(students.map((student) => [student.id, student]))),
  }
}

async function markNotified(context: Context, sessionId: string, body: JsonRecord) {
  await sessionForNotify(context, sessionId)
  const ids = Array.isArray(body.studentIds) ? body.studentIds.filter((id): id is string => typeof id === "string" && /^[a-f\d]{24}$/i.test(id)) : []
  if (!ids.length) fail(400, "Choose at least one student.")
  const updated = await prisma.attendanceRecord.updateMany({
    where: { sessionId, instituteId: context.instituteId, studentProfileId: { in: ids.slice(0, 1000) } },
    data: { parentNotifiedAt: new Date() },
  })
  return { ok: true, marked: updated.count }
}

export async function loadContext(request: PlatformRequest, instituteId: string, permission: TeacherPermission = "attendance"): Promise<Context> {
  const user = await requireUser(request.headers)
  const membership = await requireMembership(user.id, instituteId, [
    MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.CONDUCTOR, MembershipRole.VIEWER,
  ])
  await requireTeacherPermission(user, membership, permission)
  const assignments = membership.role === MembershipRole.CONDUCTOR
    ? await prisma.teacherAssignment.findMany({
      where: { instituteId, userId: user.id },
      select: { standard: true, subject: true, batch: true },
    })
    : []
  return { user, role: membership.role, instituteId, instituteName: membership.institute.name, assignments }
}

function compareRoll(a: { rollNumber: string | null; name: string }, b: { rollNumber: string | null; name: string }) {
  return (a.rollNumber || "~").localeCompare(b.rollNumber || "~", undefined, { numeric: true }) || a.name.localeCompare(b.name)
}

/** Active students of a class (and batch, when given) who study this subject. */
export async function classStudents(instituteId: string, standard: string, batch: string, subject: string | null) {
  const students = await prisma.studentProfile.findMany({
    where: { instituteId, standard, isActive: true, ...(batch ? { batch } : {}) },
    select: {
      id: true, name: true, rollNumber: true, batch: true, subjects: true, photoUpdatedAt: true,
      parentName: true, parentPhone: true,
    },
  })
  return students
    .filter((student) => !subject || !student.subjects.length || student.subjects.some((value) => same(value, subject)))
    .sort(compareRoll)
}

function uniqueSorted(values: (string | null | undefined)[]): string[] {
  return [...new Set(values.map((value) => (value || "").trim()))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
}

export async function options(context: Context) {
  const students = await prisma.studentProfile.findMany({
    where: { instituteId: context.instituteId, isActive: true },
    select: { standard: true, batch: true, subjects: true },
  })
  const allAssignments = isManager(context.role) || context.role === MembershipRole.VIEWER
    ? await prisma.teacherAssignment.findMany({
      where: { instituteId: context.instituteId },
      select: { standard: true, subject: true, batch: true },
    })
    : context.assignments
  const standards = isManager(context.role) || context.role === MembershipRole.VIEWER
    ? uniqueSorted([...students.map((student) => student.standard), ...allAssignments.map((assignment) => assignment.standard)])
    : uniqueSorted(context.assignments.map((assignment) => assignment.standard))

  const classes = standards.filter(Boolean).map((standard) => {
    const ofClass = students.filter((student) => same(student.standard, standard))
    const assignmentsOfClass = allAssignments.filter((assignment) => same(assignment.standard, standard))
    const studentBatches = uniqueSorted(ofClass.map((student) => student.batch)).filter(Boolean)
    let batches: string[]
    if (context.role === MembershipRole.CONDUCTOR) {
      const whole = assignmentsOfClass.some((assignment) => !assignment.batch)
      batches = whole
        ? ["", ...studentBatches]
        : uniqueSorted(assignmentsOfClass.map((assignment) => assignment.batch)).filter(Boolean)
    } else {
      batches = ["", ...studentBatches]
    }
    const subjects = uniqueSorted([
      ...assignmentsOfClass.map((assignment) => assignment.subject),
      ...(context.role === MembershipRole.CONDUCTOR ? [] : ofClass.flatMap((student) => student.subjects)),
    ]).filter(Boolean)
    return { standard, batches, subjects, studentCount: ofClass.length }
  })
  // Only the owner/admin chooses who taught a lecture, because it decides pay.
  const teachers = isManager(context.role)
    ? await prisma.teacherProfile.findMany({ where: { instituteId: context.instituteId }, select: { id: true, name: true, isActive: true }, orderBy: { name: "asc" } })
    : []
  return { role: context.role, canManage: isManager(context.role), today: indiaToday(), classes, teachers }
}

type SheetKey = ReturnType<typeof sheetKey>

/** This lecture in the timetable, with a substitute already filled in. */
async function plannedLecture(context: Context, key: SheetKey) {
  const day = dayString(key.date)
  return (await loadLectures(context.instituteId, day, day)).filter((lecture) => lecture.status === "ON" &&
    same(lecture.standard, key.standard) && same(lecture.subject, key.subject) && (!lecture.batch || !key.batch || same(lecture.batch, key.batch)))[key.lectureNo - 1] ?? null
}
type Planned = Awaited<ReturnType<typeof plannedLecture>>

/** Minutes from the timetable, or an hour for a lecture that is not in it. */
export function plannedMinutes(lecture: { startTime: string; endTime: string } | null): number {
  if (!lecture) return DEFAULT_MINUTES
  const at = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
  const minutes = at(lecture.endTime) - at(lecture.startTime)
  return minutes >= 5 && minutes <= 600 ? minutes : DEFAULT_MINUTES
}

/** Who gets a saved sheet's hours, or for a new sheet who most likely taught it: the timetable, else the subject's only teacher. */
async function teacherOfLecture(context: Context, key: SheetKey, planned: Planned, session: { takenByUserId: string; taughtByProfileId: string | null } | null): Promise<string | null> {
  if (session?.taughtByProfileId) return session.taughtByProfileId
  const profiles = await prisma.teacherProfile.findMany({ where: { instituteId: context.instituteId }, select: { id: true, userId: true, isActive: true } })
  if (session) return profiles.find((profile) => profile.userId === session.takenByUserId)?.id ?? null
  const active = new Set(profiles.filter((profile) => profile.isActive).map((profile) => profile.id))
  if (planned?.teacherProfileId) return active.has(planned.teacherProfileId) ? planned.teacherProfileId : null
  const assigned = await prisma.teacherAssignment.findMany({ where: { instituteId: context.instituteId }, select: { userId: true, standard: true, subject: true, batch: true } })
  const userIds = new Set(assigned.filter((item) => same(item.standard, key.standard) && same(item.subject, key.subject) &&
    (!item.batch || !key.batch || same(item.batch, key.batch))).map((item) => item.userId))
  const likely = profiles.filter((profile) => profile.isActive && profile.userId && userIds.has(profile.userId))
  return likely.length === 1 ? likely[0].id : null
}

async function chosenTeacher(context: Context, value: unknown) {
  // Left empty: nothing changes. Teachers can't give hours to anyone.
  if (!isManager(context.role) || value === undefined || value === null || value === "") return {}
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) fail(400, "Choose a valid teacher.")
  const profile = await prisma.teacherProfile.findFirst({ where: { id: value, instituteId: context.instituteId }, select: { id: true, name: true } })
  if (!profile) fail(404, "Teacher not found.")
  return { taughtByProfileId: profile.id, taughtByName: profile.name }
}

function sheetKey(body: JsonRecord | URLSearchParams) {
  const get = (key: string) => body instanceof URLSearchParams ? body.get(key) ?? undefined : body[key]
  const standard = text(get("standard"), "Class", 80)
  const batch = text(get("batch"), "Batch", 100, false)
  const subject = text(get("subject"), "Subject", 100)
  const date = parseDay(get("date") ?? indiaToday())
  const lectureNo = Number(get("lectureNo") ?? 1)
  if (!Number.isInteger(lectureNo) || lectureNo < 1 || lectureNo > 10) fail(400, "Lecture number must be between 1 and 10.")
  if (dayString(date) > indiaToday()) fail(400, "You can't take attendance for a future date.")
  return { standard, batch, subject, date, lectureNo }
}

async function getSheet(context: Context, params: URLSearchParams) {
  const key = sheetKey(params)
  if (!canTake(context, key.standard, key.batch, key.subject) && !(context.role === MembershipRole.VIEWER)) {
    fail(403, "You can only take attendance for the classes and subjects assigned to you.")
  }
  const [students, planned, session] = await Promise.all([
    classStudents(context.instituteId, key.standard, key.batch, key.subject),
    plannedLecture(context, key),
    prisma.attendanceSession.findUnique({
      where: { instituteId_standard_batch_subject_date_lectureNo: { instituteId: context.instituteId, ...key } },
      include: { records: { select: { studentProfileId: true, status: true, note: true } } },
    }),
  ])
  const recordByStudent = new Map(session?.records.map((record) => [record.studentProfileId, record]) ?? [])
  const locked = !isManager(context.role) && teacherLocked(key.date)
  return {
    session: session ? sessionSummary(session) : null,
    ...(isManager(context.role) ? { taughtByProfileId: await teacherOfLecture(context, key, planned, session) } : {}),
    // Only the owner/admin can change the length, because it decides pay. An old sheet has none until they save it.
    durationMinutes: session?.durationMinutes ?? (session && !isManager(context.role) ? DEFAULT_MINUTES : plannedMinutes(planned)),
    durationSaved: !session || session.durationMinutes !== null,
    locked,
    canEdit: canTake(context, key.standard, key.batch, key.subject) && !locked,
    students: students.map((student) => ({
      id: student.id,
      name: student.name,
      rollNumber: student.rollNumber,
      batch: student.batch,
      hasPhoto: Boolean(student.photoUpdatedAt),
      photoVersion: student.photoUpdatedAt ? student.photoUpdatedAt.getTime() : null,
      parentName: student.parentName,
      parentPhone: student.parentPhone,
      status: recordByStudent.get(student.id)?.status ?? null,
      note: recordByStudent.get(student.id)?.note ?? null,
    })),
  }
}

type SessionRow = Prisma.AttendanceSessionGetPayload<object>

function sessionSummary(session: SessionRow) {
  return {
    id: session.id,
    standard: session.standard,
    batch: session.batch,
    subject: session.subject,
    date: dayString(session.date),
    lectureNo: session.lectureNo,
    startTime: session.startTime,
    durationMinutes: session.durationMinutes,
    takenByName: session.takenByName,
    takenByUserId: session.takenByUserId,
    taughtByName: session.taughtByName,
    presentCount: session.presentCount,
    absentCount: session.absentCount,
    lateCount: session.lateCount,
    leaveCount: session.leaveCount,
    totalCount: session.totalCount,
    updatedAt: session.updatedAt,
  }
}

/** Tells parents who turned notifications on about today's Absent and Late marks, once per mark. Returns how many were told. */
async function pushAttendance(
  context: Context,
  session: SessionRow,
  rows: { studentProfileId: string; status: string; parentPushedAt: Date | null }[],
  corrected: string[],
  students: Map<string, NotifyStudent>,
): Promise<number> {
  if (dayString(session.date) !== indiaToday()) return 0
  const job = (studentId: string, words: string): PushJob => ({
    to: [parentKey(studentId)],
    instituteId: context.instituteId,
    title: context.instituteName,
    body: `${students.get(studentId)?.name || "Your child"} ${words} the ${session.subject} lecture today (${prettyDay(session.date)}).`,
    tag: `attendance-${session.id}-${studentId}`,
  })
  const fresh = rows.filter((row) => (row.status === "ABSENT" || row.status === "LATE") && !row.parentPushedAt)
  if (!fresh.length && !corrected.length) return 0
  const { reached } = await sendPush([
    ...fresh.map((row) => job(row.studentProfileId, row.status === "LATE" ? "came late for" : "was absent for")),
    ...corrected.map((studentId) => job(studentId, "was present for (corrected)")),
  ])
  const told = fresh.filter((row) => reached.has(parentKey(row.studentProfileId))).map((row) => row.studentProfileId)
  if (told.length) {
    await prisma.attendanceRecord.updateMany({ where: { sessionId: session.id, studentProfileId: { in: told } }, data: { parentPushedAt: new Date() } })
      .catch((error: unknown) => console.error("Could not save which parents were notified.", error))
  }
  return told.length
}

async function saveSheet(context: Context, body: JsonRecord) {
  const key = sheetKey(body)
  if (!canTake(context, key.standard, key.batch, key.subject)) {
    fail(403, "You can only take attendance for the classes and subjects assigned to you.")
  }
  if (!isManager(context.role) && teacherLocked(key.date)) {
    fail(403, "Attendance for this day is locked for teachers (48 hours have passed). Ask the institute owner or admin to change it.")
  }
  const startTime = text(body.startTime, "Start time", 5, false) || null
  if (startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) fail(400, "Start time must look like 10:30.")
  const durationMinutes = !isManager(context.role) || body.durationMinutes === undefined || body.durationMinutes === null || body.durationMinutes === ""
    ? null
    : Number(body.durationMinutes)
  if (durationMinutes !== null && (!Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 600)) {
    fail(400, "Lecture length must be between 5 and 600 minutes.")
  }

  const taughtBy = await chosenTeacher(context, body.taughtByProfileId)
  const newSheetMinutes = durationMinutes ?? plannedMinutes(await plannedLecture(context, key))

  if (!Array.isArray(body.records) || !body.records.length) fail(400, "Mark at least one student.")
  if (body.records.length > 1000) fail(400, "Too many students in one sheet.")
  const allowed = new Map((await classStudents(context.instituteId, key.standard, key.batch, key.subject)).map((student) => [student.id, student]))
  const seen = new Set<string>()
  const records = body.records.map((value) => {
    const record = value && typeof value === "object" ? value as JsonRecord : {}
    const studentId = text(record.studentId, "Student", 24)
    const status = text(record.status, "Status", 10).toUpperCase() as AttendanceStatus
    if (!STATUSES.includes(status)) fail(400, "Status must be present, absent, late or leave.")
    if (!allowed.has(studentId)) fail(400, "A student in this sheet is not in this class anymore. Reload and try again.")
    if (seen.has(studentId)) fail(400, "A student appears twice in this sheet.")
    seen.add(studentId)
    return { studentId, status, note: text(record.note, "Note", 200, false) || null }
  })
  const count = (status: AttendanceStatus) => records.filter((record) => record.status === status).length
  const counts = {
    presentCount: count("PRESENT"),
    absentCount: count("ABSENT"),
    lateCount: count("LATE"),
    leaveCount: count("LEAVE"),
    totalCount: records.length,
  }

  const where = { instituteId_standard_batch_subject_date_lectureNo: { instituteId: context.instituteId, ...key } }
  const session = await prisma.$transaction(async (tx) => {
    // Whoever first took the sheet stays its teacher (used for pay) unless the owner/admin chooses who taught it.
    const saved = await tx.attendanceSession.upsert({
      where,
      create: {
        instituteId: context.instituteId, ...key, startTime, durationMinutes: newSheetMinutes,
        takenByUserId: context.user.id, takenByName: context.user.name, ...taughtBy, ...counts,
      },
      update: { ...counts, ...taughtBy, ...(startTime ? { startTime } : {}), ...(durationMinutes ? { durationMinutes } : {}) },
    })
    // Keep "parent already messaged" for students whose mark didn't change.
    const previous = await tx.attendanceRecord.findMany({
      where: { sessionId: saved.id },
      select: { studentProfileId: true, status: true, parentNotifiedAt: true, parentPushedAt: true },
    })
    const notifiedBefore = new Map(previous.map((record) => [record.studentProfileId, record]))
    const rows = records.map((record) => {
      const before = notifiedBefore.get(record.studentId)
      return {
        sessionId: saved.id,
        instituteId: context.instituteId,
        studentProfileId: record.studentId,
        status: record.status,
        note: record.note,
        parentNotifiedAt: before && before.status === record.status ? before.parentNotifiedAt : null,
        parentPushedAt: before && before.status === record.status ? before.parentPushedAt : null,
      }
    })
    await tx.attendanceRecord.deleteMany({ where: { sessionId: saved.id } })
    await tx.attendanceRecord.createMany({ data: rows })
    // Parents who were already told "absent" or "late" must hear about it when that was a mistake.
    const corrected = rows.filter((row) => row.status === "PRESENT" && notifiedBefore.get(row.studentProfileId)?.parentPushedAt && notifiedBefore.get(row.studentProfileId)?.status !== "PRESENT")
    return { saved, rows, corrected }
  })

  const notify = notifyEntries(context, session.saved, session.rows, allowed)
  const pushed = await pushAttendance(context, session.saved, session.rows, session.corrected.map((row) => row.studentProfileId), allowed)
  return { session: sessionSummary(session.saved), notify, pushed }
}

function dateRange(params: URLSearchParams, defaultDays: number) {
  const to = params.get("to") ? parseDay(params.get("to"), "To date") : parseDay(indiaToday())
  const from = params.get("from") ? parseDay(params.get("from"), "From date") : new Date(to.getTime() - defaultDays * DAY_MS)
  if (from > to) fail(400, "The start date must be before the end date.")
  if (to.getTime() - from.getTime() > 400 * DAY_MS) fail(400, "Choose a period of at most about a year.")
  return { from, to }
}

async function ownProfileIds(context: Context): Promise<string[]> {
  return (await prisma.teacherProfile.findMany({ where: { instituteId: context.instituteId, userId: context.user.id }, select: { id: true } })).map((profile) => profile.id)
}

async function listSessions(context: Context, params: URLSearchParams) {
  const { from, to } = dateRange(params, 30)
  const where: Prisma.AttendanceSessionWhereInput = {
    instituteId: context.instituteId,
    date: { gte: from, lte: to },
  }
  const standard = params.get("standard")?.trim()
  const subject = params.get("subject")?.trim()
  if (standard) where.standard = standard
  if (params.has("batch") && params.get("batch") !== "all") where.batch = params.get("batch")?.trim() || ""
  if (subject) where.subject = subject
  if (context.role === MembershipRole.CONDUCTOR) {
    where.OR = [{ takenByUserId: context.user.id }, { taughtByProfileId: { in: await ownProfileIds(context) } }]
  }
  const sessions = await prisma.attendanceSession.findMany({
    where,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: 300,
  })
  // How many parents (with a phone saved) still need a message, per sheet.
  const pending = await prisma.attendanceRecord.findMany({
    where: {
      instituteId: context.instituteId,
      sessionId: { in: sessions.filter((session) => session.absentCount + session.lateCount + session.leaveCount > 0).map((session) => session.id) },
      status: { in: NOTIFY_STATUSES },
      parentNotifiedAt: null,
    },
    select: { sessionId: true, studentProfileId: true },
  })
  const withPhone = new Set((await prisma.studentProfile.findMany({
    where: { instituteId: context.instituteId, id: { in: [...new Set(pending.map((record) => record.studentProfileId))] }, parentPhone: { not: null } },
    select: { id: true },
  })).map((student) => student.id))
  const toNotify = new Map<string, number>()
  for (const record of pending) {
    if (withPhone.has(record.studentProfileId)) toNotify.set(record.sessionId, (toNotify.get(record.sessionId) || 0) + 1)
  }
  return {
    sessions: sessions.map((session) => ({
      ...sessionSummary(session),
      toNotify: toNotify.get(session.id) || 0,
      canEdit: isManager(context.role) || (canTake(context, session.standard, session.batch, session.subject) && !teacherLocked(session.date)),
    })),
  }
}

async function register(context: Context, params: URLSearchParams) {
  const standard = text(params.get("standard"), "Class", 80)
  const batch = (params.get("batch") || "").trim()
  const month = params.get("month") || indiaToday().slice(0, 7)
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail(400, "Month must look like 2026-12.")
  if (!canViewClass(context, standard, batch)) fail(403, "You can only see registers for your own classes.")
  const subject = params.get("subject")?.trim() || ""
  const from = new Date(`${month}-01T00:00:00Z`)
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1))

  const subjectFilter: Prisma.AttendanceSessionWhereInput = subject
    ? { subject }
    : context.role === MembershipRole.CONDUCTOR
      ? { subject: { in: [...new Set(context.assignments.filter((assignment) => same(assignment.standard, standard)).map((assignment) => assignment.subject))] } }
      : {}
  const sessions = await prisma.attendanceSession.findMany({
    where: {
      instituteId: context.instituteId,
      standard,
      date: { gte: from, lt: to },
      // A batch register includes that batch's lectures and whole-class lectures.
      ...(batch ? { batch: { in: [batch, ""] } } : {}),
      ...subjectFilter,
    },
    orderBy: [{ date: "asc" }, { subject: "asc" }, { lectureNo: "asc" }],
    include: { records: { select: { studentProfileId: true, status: true } } },
  })
  const students = await classStudents(context.instituteId, standard, batch, null)
  const rows = students.map((student) => {
    const marks: Record<string, string> = {}
    const counts = { present: 0, absent: 0, late: 0, leave: 0 }
    for (const session of sessions) {
      const record = session.records.find((item) => item.studentProfileId === student.id)
      if (!record) continue
      marks[session.id] = record.status
      if (record.status === "PRESENT") counts.present++
      else if (record.status === "ABSENT") counts.absent++
      else if (record.status === "LATE") counts.late++
      else if (record.status === "LEAVE") counts.leave++
    }
    return { id: student.id, name: student.name, rollNumber: student.rollNumber, batch: student.batch, marks, ...counts, percent: attendancePercent(counts) }
  })
  return {
    month,
    standard,
    batch,
    subject,
    sessions: sessions.map((session) => ({
      id: session.id, date: dayString(session.date), subject: session.subject, lectureNo: session.lectureNo,
      batch: session.batch, takenByName: session.takenByName,
    })),
    students: rows,
  }
}

/** One student's attendance summary. Shared by the staff view, the student portal and parent reports. */
export async function studentAttendanceSummary(instituteId: string, studentId: string, since?: Date) {
  const records = await prisma.attendanceRecord.findMany({
    where: { instituteId, studentProfileId: studentId, ...(since ? { session: { is: { date: { gte: since } } } } : {}) },
    select: { status: true, note: true, session: { select: { date: true, subject: true, lectureNo: true } } },
  })
  records.sort((a, b) => b.session.date.getTime() - a.session.date.getTime())
  const tally = (list: typeof records) => {
    const counts = { present: 0, absent: 0, late: 0, leave: 0 }
    for (const record of list) {
      if (record.status === "PRESENT") counts.present++
      else if (record.status === "ABSENT") counts.absent++
      else if (record.status === "LATE") counts.late++
      else if (record.status === "LEAVE") counts.leave++
    }
    return { ...counts, lectures: list.length, percent: attendancePercent(counts) }
  }
  const subjects = uniqueSorted(records.map((record) => record.session.subject)).filter(Boolean)
  return {
    overall: tally(records),
    bySubject: subjects.map((subject) => ({ subject, ...tally(records.filter((record) => record.session.subject === subject)) })),
    recentAbsences: records
      .filter((record) => record.status === "ABSENT")
      .slice(0, 10)
      .map((record) => ({ date: dayString(record.session.date), subject: record.session.subject })),
    recent: records.slice(0, 30).map((record) => ({
      date: dayString(record.session.date), subject: record.session.subject, status: record.status,
    })),
  }
}

export async function dispatchAttendanceRequest(
  request: PlatformRequest,
  path: string,
  body: JsonRecord,
): Promise<PlatformResponse | null> {
  const route = /^\/institutes\/([a-f\d]{24})\/attendance\/(options|sheet|sessions|register|students)(?:\/([a-f\d]{24})(?:\/(notify|notified))?)?$/.exec(path)
  if (!route) return null
  const [, instituteId, section, itemId, action] = route
  const method = request.method.toUpperCase()
  const params = new URL(request.url, "http://localhost").searchParams
  const context = await loadContext(request, instituteId)

  if (section === "options" && method === "GET" && !itemId) return ok(await options(context))
  if (section === "sheet" && !itemId) {
    if (method === "GET") return ok(await getSheet(context, params))
    if (method === "PUT") return ok(await saveSheet(context, body))
  }
  if (section === "sessions" && action && itemId) {
    if (action === "notify" && method === "GET") return ok(await notifyList(context, itemId))
    if (action === "notified" && method === "POST") return ok(await markNotified(context, itemId, body))
    fail(405, "This attendance action is not supported.")
  }
  if (action) fail(404, "Not found.")
  if (section === "sessions") {
    if (method === "GET" && !itemId) return ok(await listSessions(context, params))
    if (method === "DELETE" && itemId) {
      if (!isManager(context.role)) fail(403, "Only the owner or an admin can delete an attendance sheet.")
      const deleted = await prisma.attendanceSession.deleteMany({ where: { id: itemId, instituteId } })
      if (!deleted.count) fail(404, "Attendance sheet not found.")
      await prisma.attendanceRecord.deleteMany({ where: { sessionId: itemId } })
      return ok({ ok: true })
    }
  }
  if (section === "register" && method === "GET" && !itemId) return ok(await register(context, params))
  if (section === "students" && method === "GET" && itemId) {
    const student = await prisma.studentProfile.findFirst({ where: { id: itemId, instituteId }, select: { id: true, standard: true, batch: true } })
    if (!student) fail(404, "Student not found.")
    if (!canViewClass(context, student.standard, student.batch || "")) fail(403, "You can only see attendance for your own classes.")
    return ok(await studentAttendanceSummary(instituteId, student.id))
  }
  fail(405, "This attendance action is not supported.")
}
